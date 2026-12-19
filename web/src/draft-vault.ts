import {v2} from './api'

export const vaultError='Не удалось защитить черновик · Проверьте доступ к системному хранилищу в настройках аккаунта'
export const draftWriteError='Черновик сохранён только в памяти · Не закрывайте приложение до сохранения записи'
export type Sealed={version:1;iv:Uint8Array<ArrayBuffer>;data:ArrayBuffer}
const encoder=new TextEncoder()

export async function draftKey(token:string){
    if(!window.__OPENLIFE_DESKTOP__)return null
    const result=await v2<{protected:boolean;key?:string}>(token,'/desktop/protection/draft',{method:'POST'})
    if(result.protected===false)return null
    if(result.protected!==true||!result.key)throw Error(vaultError)
    const raw=Uint8Array.from(atob(result.key),c=>c.charCodeAt(0))
    try{
        if(raw.length!==32)throw Error(vaultError)
        return await crypto.subtle.importKey('raw',raw,'AES-GCM',false,['encrypt','decrypt'])
    }finally{raw.fill(0)}
}

export async function sealDraft(secret:CryptoKey,label:string,bytes:ArrayBuffer):Promise<Sealed>{
    const iv=crypto.getRandomValues(new Uint8Array(12))
    const data=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:encoder.encode(label)},secret,bytes)
    return {version:1,iv,data}
}

export function unsealDraft(secret:CryptoKey,label:string,part:Sealed){
    if(part?.version!==1)throw Error(vaultError)
    return crypto.subtle.decrypt({name:'AES-GCM',iv:part.iv,additionalData:encoder.encode(label)},secret,part.data)
}
