import {createLab} from './core.mjs'
import {relations} from './v02.mjs'
import {readSnapshot} from './v03.mjs'

export const version='0.4'
export const snapshot=(port,options)=>readSnapshot(version,port,options)

// Root handles stay with a trusted host. Each instance has one provisioned space.
export const openCore=options=>makeCore(version,options)
export function makeCore(version,{owner,space,storage},multi=false){
  if(![owner,space].every(s=>typeof s==='string'&&/^[A-Za-z0-9_.:-]{1,128}$/.test(s)))throw Error('INVALID')
  const bind=createLab(version,[...relations,'application','precedes'],{storage,pinOwner:true,multi})
  return function authorize(grant){
    if(grant.space!==space||grant.role==='owner'&&grant.actor!==owner)throw Error('DENIED')
    return bind(grant)
  }
}
