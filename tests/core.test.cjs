const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {workspacePath, extractFix, modelUrl} = require('../out/policy');
const {readChat} = require('../out/chat');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'synapse-'));
test.after(() => fs.rmSync(root,{recursive:true,force:true}));
test('new nested paths remain relative to the canonical workspace', () => {
  assert.equal(workspacePath(root,'src/ui.ts'),path.join(fs.realpathSync(root),'src','ui.ts'));
});
test('outside and protected targets are rejected', () => {
  for (const name of ['../outside','/root','C:\\temp','..\\file','.git/config','.env.local','.vscode/tasks.json','dir/.github/test']) {
    assert.throws(()=>workspacePath(root,name),name);
  }
});
test('linked directories are skipped', () => {
  fs.symlinkSync(os.tmpdir(),path.join(root,'link'),'junction');
  assert.throws(()=>workspacePath(root,'link/child'));
});
test('keep code and indentation, reject incomplete fences',()=>{
  assert.equal(extractFix('```ts\n  return true;\n```'),'  return true;');
  assert.equal(extractFix('```ts\nreturn true;'),'');
  assert.equal(extractFix('a = 1'),'a = 1');
});
test('endpoint accepts HTTP(S) without credentials',()=>{
  assert.equal(modelUrl('http://localhost:11434/v1'),'http://localhost:11434/v1');
  assert.throws(()=>modelUrl('file:///tmp/model'));
  assert.throws(()=>modelUrl('https://example:pass@example.com'));
});
test('streaming survives one-byte chunks, CRLF, unicode and an unterminated last line',async()=>{
  const frames=['A','✓'].map(content=>'data: '+JSON.stringify({choices:[{delta:{content}}]})).join('\r\n\r\n');
  const data = new TextEncoder().encode(frames);
  const stream=new ReadableStream({start(c){for(const b of data)c.enqueue(Uint8Array.of(b));c.close();}});
  const seen=[];
  assert.equal(await readChat(new Response(stream),s=>seen.push(s)),'A✓');
  assert.deepEqual(seen,['A','A✓']);
});
test('stop at the terminal event',async()=>{
  assert.equal(await readChat(new Response('data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n\ndata: invalid'),()=>{}),'ok');
});
test('non-streaming JSON is consumed once',async()=>{
  assert.equal(await readChat(Response.json({choices:[{message:{content:'ok'}}]}),()=>{}),'ok');
});
test('empty and unsuccessful replies fail explicitly',async()=>{
  await assert.rejects(readChat(new Response('data: [DONE]'),()=>{}));
  await assert.rejects(readChat(new Response('',{status:503}),()=>{}),/503/);
});
test('inline completions retain names, newlines and meaningful spaces',()=>{
  const {inlineText} = require('../out/policy');
  assert.equal(inlineText('const result = ', 'computeValue(input);'),'computeValue(input);');
  assert.equal(inlineText('ret','return user.name;'),'urn user.name;');
  assert.equal(inlineText('if (ready) {','\n  saveDraft();\n}'),'\n  saveDraft();\n}');
});
