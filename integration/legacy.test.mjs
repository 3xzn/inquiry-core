import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,readFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {isAbsolute,join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {graphV1} from 'inquiry-core/compat'

const dir=process.env.INQUIRY_PLUGIN_DIR
if (!dir || !isAbsolute(dir)) throw Error('请显式设置 INQUIRY_PLUGIN_DIR，指向问学仓库绝对路径')
const load=file=>import(pathToFileURL(join(dir,file)))
const {openMemory}=await load('memory.js')
const {openLibrary}=await load('library.js')
const {collect}=await load('examples/atlas/export.mjs')

test('临时 v6 库的旧图、过滤、跨页引用和 Atlas 逐项等价，读取不修改主库',t=>{
  const homeDir=mkdtempSync(join(tmpdir(),'old-inquiry-'))
  t.after(()=>rmSync(homeDir,{recursive:true,force:true,maxRetries:3}))
  const m=openMemory({homeDir})
  const path=m.dbPath
  const questions=[]
  let shared
  try {
    shared=m.recordGround({content:'认出完全平方',source:'合成例题'})
    for (const sessionId of ['a','b']) {
      m.saveSession(sessionId,{topic:'选据'})
      const q=m.recordEvent({sessionId,kind:'question',object:'配方',domains:['代数','数学'],
        question:'如何想到配方？',quote:'如何想到配方？',sourceKind:'he_asked'})
      questions.push(q.id)
      const a=m.recordEvent({sessionId,kind:'answer',answerTo:q.id,result:'两种解法'})
      for (const connection of ['倒推','展开']) {
        m.recordLine({questionId:q.id,answerEventId:a.id,connection,result:'完全平方',grounds:[shared]})
      }
    }
  } finally {m.close()}
  const before=readFileSync(path)
  const legacy=openLibrary(path)
  try {
    const compat=graphV1(legacy.graph)
    const queries=[{}, {id:questions[0]}, {neighborOf:questions[1]}, {kind:'line',limit:1,offset:1},
      {kind:'question',primaryDomain:'数学'}, {sessionId:'a',object:'配方'}, {query:'如何 配方'},
      {edgeOffset:1,limit:2},{domain:'代数'}, {from:0,to:1}, {kind:'ground'}, {id:shared.id}]
    for(const params of queries) for (const detail of ['summary','full']) {
      const options={...params,detail}
      assert.deepEqual(compat.graph(options),legacy.graph(options))
    }
    const one=compat.inspect('v6',{id:questions[0]})
    assert.ok(one.outside.length>0)
    for(const scope of [{},{sessionId:'a'},{sessionId:'b'},{domain:'数学'},{query:'找不到'}]){
      const original=collect(legacy.graph,scope)
      assert.deepEqual(collect(compat.graph,scope),original)
      if(scope.sessionId) assert.equal(original.questions.length,1)
    }
    const atlas=collect(compat.graph,{})
    assert.equal(atlas.questions.length,2)
    assert.deepEqual(atlas.questions.map(q=>q.lines.length),[2,2])
    assert.equal(atlas.grounds.length,1)
  } finally {legacy.close()}
  assert.deepEqual(readFileSync(path),before)
})
