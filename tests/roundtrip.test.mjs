import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';

const cli = fileURLToPath(new URL('../node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js', import.meta.url));
const extension = process.env.RELAY_TEST_PACKED_ENTRY ?? fileURLToPath(new URL('../index.ts', import.meta.url));

test('real Pi: migrate once, restart independently, export and restart without Relay', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'pi-roundtrip-'));
  t.after(() => rm(dir, { force:true, recursive:true }));
  const requests = [];
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const part of req) body += part;
    requests.push([req.url, req.headers.authorization, req.headers['x-site'], req.headers['x-model'], JSON.parse(body).model]);
    res.writeHead(400, {'content-type':'application/json'});
    res.end(JSON.stringify({error:{message:'local test stop'}}));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const baseUrl = `http://127.0.0.1:${server.address().port}/v1`;
  const profiles = join(dir,'relay-profiles.json'), models = join(dir,'models.json');
  const native = JSON.stringify({providers:{example:{baseUrl, api:'openai-completions', apiKey:'$TEST_KEY', headers:{'X-Site':'${TEST_SITE}'}, models:[
    {id:'sample', maxTokens:2048, headers:{'X-Model':'$TEST_MODEL'}, samplingParams:{temperature:0.5}, samplingParamsByThinkingLevel:{high:{temperature:0.2}}},
    {id:'paint',type:'image',api:'openrouter-images',output:['image']},
    {id:'judge',type:'classifier',api:'openai-decisions',contextWindow:4096}],
    modelOverrides:{sample:{contextWindow:64000,inputLimits:{maxRequestBytes:5000000}}}, imageModelOverrides:{paint:{name:'Painter'}}, classifierModelOverrides:{judge:{contextWindow:8192}}},
    other:{baseUrl, apiKey:'dummy', models:[{id:'next',api:'openai-completions'}]}}});
  await writeFile(models,native);
  const env = {PI_CODING_AGENT_DIR:dir, HOME:dir, USERPROFILE:dir, PATH:process.env.PATH, TEST_KEY:'dummy-key',TEST_SITE:'dummy-site',TEST_MODEL:'dummy-model'};
  if (process.env.SystemRoot) env.SystemRoot = process.env.SystemRoot;
  async function run(action) {
    const plugin = join(dir, 'driver.ts');
    const event = join(dir, `${action}.json`);
    await writeFile(plugin, `
      import { writeFile } from 'node:fs/promises';
      ${action === 'native' ? '' : `import relay from ${JSON.stringify(extension)};`}
      export default async function(pi) {
        let command;
        ${action === 'native' ? '' : 'await relay({...pi,registerCommand(name,opts){command=opts.handler}});'}
        pi.on('session_start', async (_, ctx) => {
          let confirmations=0; const log=[];
          const ui={...ctx.ui, confirm(a,b){ confirmations++; log.push(a,b); return true; },
            select(_,opts){if (!confirmations) return opts[0]},input(){return 'models.export.json'},notify(s){log.push(s)}};
          const action=${JSON.stringify(action)};
          if (action==='migrate'||action==='export') await command(action,{...ctx,ui,cwd:${JSON.stringify(dir)},isIdle:()=>true});
          const r=ctx.modelRegistry;
          await writeFile(${JSON.stringify(event)},JSON.stringify({log,confirmations,
            advanced:[r.find('example','sample')?.samplingParams?.temperature, r.find('example','sample')?.samplingParamsByThinkingLevel?.high?.temperature,
              r.find('example','sample')?.inputLimits?.maxRequestBytes],
            models:[r.find('example','sample')?.contextWindow,r.getModelsOfType('image','example')[0]?.name,
              r.getModelsOfType('classifier','example')[0]?.contextWindow,r.find('other','next')?.id,ctx.model?.id]}));
        });
      }`);
    const child = promisify(execFile)(process.execPath,[cli,'--offline','--no-session','--no-extensions','-e',plugin,'--model','example/sample','-p','test'],{cwd:dir,env,timeout:20000});
    child.child.stdin.end();
    const failure=await child.catch(e=>`${e.stderr} ${e.stdout}`);
    const info=JSON.parse(await readFile(event,'utf8').catch(()=>assert.fail(failure)));
    assert.equal(info.confirmations,['migrate','export'].includes(action)?1:0,JSON.stringify(info));
    assert.doesNotMatch(JSON.stringify(info.log),/dummy-(key|site|model)/);
    assert.deepEqual(info.models,[64000,'Painter',8192,'next','sample'],JSON.stringify(info));
    assert.deepEqual(info.advanced,[0.5,0.2,5000000]);
    assert.match(failure,/local test stop/);
    assert.deepEqual(requests.splice(0),[['/v1/chat/completions','Bearer dummy-key','dummy-site','dummy-model','sample']]);
  }
  await run('migrate');
  assert.equal(await readFile(models,'utf8'),native);
  const saved=await readFile(profiles,'utf8');
  assert.doesNotMatch(saved,/dummy-(key|site|model)/);
  assert.equal(Object.keys(JSON.parse(saved).providers).length,2);
  await run('coexist');
  await rename(models,models+'.saved');
  await run('export');
  const output=join(dir,'models.export.json');
  assert.doesNotMatch(await readFile(output,'utf8'),/dummy-(key|site|model)/);
  await rename(output,models);
  await run('native');
});
