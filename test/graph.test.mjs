import test from 'node:test'
import assert from 'node:assert/strict'
import {graphV1} from 'inquiry-core/compat'

const page={version:1,nodes:[{kind:'line',id:'l1',label:'原文',status:'proposed'}],
  edges:[{from:'l1',to:'q1',kind:'explains',note:'',ref:''}],nextOffset:2,nextEdgeOffset:null}

test('旧图保留页外端点、原编号、缺失值和出处，不推断本人态度',()=>{
  const reader=graphV1(()=>page)
  const a=reader.inspect('legacy-a',{detail:'full'})
  assert.deepEqual(a.page,page)
  assert.deepEqual(a.outside,['q1'])
  assert.deepEqual(a.references,[{version:1,source:'legacy-a',id:'l1',kind:'line'}])
  assert.notDeepEqual(reader.inspect('legacy-b').references,a.references)
  a.page.edges[0].to='changed'
  assert.equal(page.edges[0].to,'q1')
})

test('兼容读取保留过滤，摘要不带详情，不泄露上游附加字段',()=>{
  const input={domain:'数学',from:1,offset:1,limit:1}
  const api=graphV1(params=>{
    assert.deepEqual(params,input)
    return {...page,db:'hidden',nodes:[{...page.nodes[0],profile:'hidden',data:{note:'hidden'}}]}
  })
  assert.deepEqual(api.graph(input),page)
  assert.deepEqual(Object.keys(api),['graph','inspect'])
})

test('未知版本、停滞游标、重复编号和不相关的边直接拒绝',()=>{
  assert.throws(()=>graphV1(()=>({...page,version:2})).graph(),/VERSION/)
  for(const patch of [{nextOffset:0},{nodes:[...page.nodes,...page.nodes]},
    {edges:[{from:'x',to:'q1',kind:'explains'}]}]){
    assert.throws(()=>graphV1(()=>({...page,...patch})).graph(),/INVALID_GRAPH_V1/)
  }
})

test('详情也只传递 v1 约定的字段，保留空值、不增补缺列',()=>{
  const reader=graphV1(()=>({...page,nodes:[{...page.nodes[0],data:{connection:null,profile:'private'}}]}))
  assert.deepEqual(reader.graph({detail:'full'}).nodes[0].data,{connection:null})
})
