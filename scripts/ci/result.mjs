import assert from 'node:assert/strict';
const jobs=JSON.parse(process.env.RESULTS);
for (const name of ['deno-edge-check','images','librecarga-sql','quality-gate','quality-policy','secrets','bridge-plan']) {
  assert.equal(jobs[name]?.result,'success',name+' incompleto');
}
