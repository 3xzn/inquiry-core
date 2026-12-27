import {makeCore} from './v04.mjs'
import {readSnapshot} from './v03.mjs'
export const version='0.5'
export const openCore=options=>makeCore(version,options,true)
export const snapshot=(port,options)=>readSnapshot(version,port,options)
