#!/usr/bin/env node
import assert from 'node:assert/strict';
import { loadProductionEngine } from './balance-engine.mjs';

const engine = loadProductionEngine(undefined, { silencePresentation:false });
const counters = { buffers:0, sources:0, oscillators:0, resumes:0, suspends:0 };

function audioParam() {
  return {
    value:0,
    setValueAtTime() {},
    linearRampToValueAtTime() {},
    exponentialRampToValueAtTime() {}
  };
}

class FakeAudioContext {
  constructor() {
    this.state = 'suspended';
    this.sampleRate = 48000;
    this.currentTime = 0;
    this.destination = {};
  }
  createGain() { return { gain:audioParam(), connect() {} }; }
  createBuffer(_channels, length, sampleRate) {
    counters.buffers++;
    const data = new Float32Array(length);
    return { duration:length / sampleRate, getChannelData() { return data; } };
  }
  createBufferSource() {
    counters.sources++;
    return { buffer:null, connect() {}, start() {}, stop() {} };
  }
  createBiquadFilter() {
    return { type:'', frequency:audioParam(), connect() {} };
  }
  createOscillator() {
    counters.oscillators++;
    return { type:'', frequency:audioParam(), connect() {}, start() {}, stop() {} };
  }
  resume() {
    counters.resumes++;
    this.state = 'running';
    return Promise.resolve();
  }
  suspend() {
    counters.suspends++;
    this.state = 'suspended';
    return Promise.resolve();
  }
}

engine.sandbox.AudioContext = FakeAudioContext;
const sfx = engine.runtime.Sfx;
assert.equal(sfx.enabled, true, 'Sound must default to enabled when no preference exists');
sfx.init();
assert.ok(sfx.ctx instanceof FakeAudioContext, 'Sound must initialize from a user gesture');
assert.equal(counters.buffers, 1, 'Sound must allocate one reusable noise buffer');

sfx.resume();
assert.equal(counters.resumes, 1, 'Enabled sound may wake its AudioContext');
sfx.noise(.18, .2, 900);
sfx.noise(.12, .2, 1200);
assert.equal(counters.buffers, 1, 'Repeated hits must reuse the noise buffer');
assert.equal(counters.sources, 2, 'Each hit may create only a lightweight buffer source');
assert.equal(counters.resumes, 2, 'A later sound may wake an AudioContext that slept after idle');
assert.equal(counters.suspends, 2, 'The immediate timer harness must exercise idle suspension after every sound burst');
assert.equal(sfx.ctx.state, 'suspended', 'An idle AudioContext must not stay running');

assert.equal(sfx.toggle(), false, 'Sound toggle must mute');
assert.equal(engine.sandbox.localStorage.getItem('spin-fighter:sound:v1'), 'off');
assert.equal(counters.suspends, 2, 'Muting an already idle AudioContext must not duplicate suspension');
sfx.resume();
assert.equal(counters.resumes, 2, 'A muted spin must not wake the AudioContext');

assert.equal(sfx.toggle(), true, 'Sound toggle must unmute');
assert.equal(engine.sandbox.localStorage.getItem('spin-fighter:sound:v1'), 'on');
assert.equal(counters.resumes, 3, 'Unmuting may wake the AudioContext once');
assert.equal(counters.suspends, 3, 'Audible confirmation must return the context to idle sleep');
assert.ok(counters.oscillators >= 1, 'Unmuting must provide audible confirmation');
assert.equal(counters.buffers, 1, 'Unmuting must not allocate a second noise buffer');

sfx.toggle();
sfx.resume();
assert.equal(counters.resumes, 3, 'Muted audio must remain asleep on later rounds');

console.log('Audio lifecycle verified: muted and idle contexts sleep; hit noise reuses one buffer.');
