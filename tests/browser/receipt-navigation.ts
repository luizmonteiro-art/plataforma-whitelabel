export const useRouter=()=>({push:(path:string)=>location.assign(path)})
export const useSearchParams=()=>new URLSearchParams(location.search)
