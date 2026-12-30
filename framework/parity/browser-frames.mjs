// Browser-only Fetch API comparisons. Inject fetch to avoid network traffic.
export async function compare(api){
  const results={}
  async function capture(options,status=200,type='text/html',label=''){
    const input='./data?a=1#part'
    const trace=[]
    const fetch=async (url,init)=>{
      const {headers,body,method,signal,mode}=init
      let payload=null
      if(body instanceof FormData)payload=Array.from(body,([k,v])=>[k,typeof v==='string'?v:[v.name,v.size]])
      else if(body instanceof Blob)payload=[body.type,await body.text()]
      else if(body!=null)payload=body.toString()
      trace.push([url,method??null,Object.fromEntries(new Headers(headers)),payload,signal===options?.signal,mode])
      return new Response(status===304?null:'abc',{status,headers:{'content-type':type}})
    }
    try{
      const res=await api.defaultResolveFrame(input,options,{fetch})
      trace.push([res.status,res.bodyUsed,await res.text()])
    }catch(e){trace.push(e.message)}
    results[label]=trace
  }
  const formData=new FormData()
  formData.append('a','1')
  formData.append('a','A + &\nB\rC\r\nD')
  formData.append('b\rx','茶')
  formData.append('list',new File(['test'],'a b.txt'))
  for(const method of [undefined,'GET','head','post','PATCH','DELETE'])for(const encType of [undefined,'MULTIPART/FORM-DATA','TeXt/PlAiN','application/x-www-form-urlencoded','other']){
    for(const target of [undefined,'',' frame '])await capture({formData,method,encType,target,signal:new AbortController().signal},200,'text/plain',[method,encType,target].map(String).join('/'))
  }
  for(const status of [200,299,300,301,304,400,404,499,500,502])for(const type of ['text/plain','TeXt/HtmL; charset=utf-8','application/xml'])
    await capture(undefined,status,type,[status,type].join('/'))
  return results
}
