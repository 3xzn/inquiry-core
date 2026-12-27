// Optional lifecycle support. No product services, authority or data supplied.
const deny=code=>{throw Error(code)}
function runCleanup(actions){
  const errors=[]
  for(const fn of actions)try{fn()}catch(e){errors.push(e)}
  if(errors.length)throw new AggregateError(errors,'CLEANUP')
}
export function services(){
  const offered=new Map(),mounted=new Map()
  function provide(name,major,build){
    if(!name||!Number.isSafeInteger(major)||major<1||typeof build!=='function')deny('INVALID')
    if(offered.has(name))deny('DUPLICATE')
    const entry={major,build}
    offered.set(name,entry)
    return ()=>{
      if(offered.get(name)!==entry)return
      offered.delete(name)
      runCleanup([...mounted.values()].filter(m=>m.uses.has(entry)).map(m=>m.close))
    }
  }
  function mount(id,needs,policy){
    if(mounted.has(id))deny('DUPLICATE')
    const api=Object.create(null),uses=new Set(),dispose=[]
    let active=true
    const check=()=>{if(!active)deny('REVOKED')}
    const close=()=>{
      if(!active)return
      active=false
      mounted.delete(id)
      runCleanup(dispose.reverse())
    }
    const plan=[]
    for(const [name,major] of Object.entries(needs)){
      const service=offered.get(name)
      if(!service||service.major!==major)deny('UNAVAILABLE')
      if(!Object.hasOwn(policy,name))deny('DENIED')
      plan.push([name,service])
    }
    try{
      for(const [name,service] of plan){
        uses.add(service)
        const invoke=service.build({id,grant:policy[name],onClose:f=>dispose.push(f),active:()=>active})
        if(typeof invoke!=='function')deny('INVALID')
        api[name]=async (...args)=>{
          check()
          const result=await invoke(...structuredClone(args))
          check()
          return structuredClone(result)
        }
      }
      mounted.set(id,{uses,close})
      return {api:Object.freeze(api),close}
    }catch(e){close();throw e}
  }
  return {provide,mount}
}

