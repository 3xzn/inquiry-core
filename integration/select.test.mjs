import {test} from 'node:test'
import assert from 'node:assert/strict'
import {isAbsolute,join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {snapshot} from 'inquiry-core'
import {scene} from '../test/scene.mjs'

const dir=process.env.INQUIRY_PLUGIN_DIR
assert.ok(dir && isAbsolute(dir),'Set INQUIRY_PLUGIN_DIR')
const {shareStudy}=await import(pathToFileURL(join(dir,'core-study.js')))
const {explainInContext}=await import(pathToFileURL(join(dir,'examples/atlas/study.mjs')))

test('局部读经问学授权裁剪与完整回放一致，Atlas 不获得未许可内容',async t=>{
  const {api,me,tutor}=await scene(t)
  const q=await me.say('question','怎样想到？')
  const hidden=await me.say('question','不分享这一问')
  const basis=await me.say('attempt','试着倒推')
  const account=await tutor.say('account','看目标形式',{responds:[hidden,q],basis})
  const aliases={q,basis,account}
  let authorized=true
  const options={aliases,authorized:()=>authorized,port:me.port}
  const full=shareStudy({...options,snapshot})
  const local=shareStudy({...options,snapshot:()=>api.select(me.ticket,Object.values(aliases))})
  async function compare(){
    const view=await local()
    assert.deepEqual(view,await full())
    assert.ok(!JSON.stringify(view).includes('不分享'))
    return explainInContext(view,'account')
  }
  const before=await compare()
  assert.deepEqual(before.questions.map(x=>x.key),['q'])
  assert.deepEqual(before.basis.map(x=>x.key),['basis'])
  await me.withdraw(hidden)
  assert.equal(await compare(),null)
  authorized=false
  await assert.rejects(local(),/DENIED/)
})
