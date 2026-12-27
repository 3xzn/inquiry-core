import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,cpSync,rmSync,readFileSync,mkdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'

test('仅按包白名单复制，禁用文件写入、外部读取及宿主模块后仍能独立运行',t=>{
  const root=mkdtempSync(join(tmpdir(),'core-no-host-'))
  t.after(()=>rmSync(root,{recursive:true,force:true,maxRetries:3}))
  const dest=join(root,'node_modules','inquiry-core')
  mkdirSync(dest,{recursive:true})
  const repo=fileURLToPath(new URL('../',import.meta.url))
  const {files}=JSON.parse(readFileSync(join(repo,'package.json'),'utf8'))
  assert.deepEqual(files,['core'])
  for (const part of ['package.json',...files]) cpSync(join(repo,part),join(dest,part),{recursive:true})
  const script=`
    import assert from 'node:assert/strict'
    import {registerHooks} from 'node:module'
    assert.equal(process.permission.has('fs.write'),false)
    registerHooks({resolve(spec,ctx,next){
      if (!spec.startsWith('./') && !spec.startsWith('../') &&
          !['node:crypto','inquiry-core','inquiry-core/core','inquiry-core/compat'].includes(spec))
        throw Error('unexpected import '+spec)
      return next(spec)
    }})
    const core=await import('inquiry-core')
    assert.equal(core,await import('inquiry-core/core'))
    const {graphV1}=await import('inquiry-core/compat')
    assert.equal(typeof graphV1,'function')
    const api=await core.openCore({space:'test',owner:'me'})
    const port=await api.connect(await api.issue({role:'owner',actor:'me',via:'demo',writer:'w',allowed:['say','read']}))
    const answer=await port({v:'0.6',op:'say',key:'k',args:{kind:'attempt',text:'试一试',links:[]}})
    assert.equal(answer.ok,true)
    assert.equal((await core.snapshot(port)).statements[0].kind,'attempt')
    await api.close()
  `
  const result=spawnSync(process.execPath,['--permission','--allow-fs-read='+root,'--input-type=module','-e',script],
    {cwd:root,env:{SystemRoot:process.env.SystemRoot ?? ''},encoding:'utf8',timeout:15000})
  assert.equal(result.status,0,result.stderr || String(result.error))
})
