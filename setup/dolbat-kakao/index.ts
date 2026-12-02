const project = Deno.env.get("SUPABASE_URL")!;
const callback = project + "/functions/v1/dolbat-kakao/callback";
const site = "https://pjs0209.github.io/dolbal-lounge/";
const baseHeaders = {"Cache-Control":"no-store", "Referrer-Policy":"no-referrer", "X-Content-Type-Options":"nosniff"};
const plain = (s:string,status=200) => new Response(s,{status,headers:{...baseHeaders,"Content-Type":"text/plain; charset=utf-8"}});
const hex = (a:Uint8Array) => Array.from(a,b=>b.toString(16).padStart(2,"0")).join("");
const random = () => hex(crypto.getRandomValues(new Uint8Array(32)));
async function sha(s:string) {return hex(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s))));}
async function bridge(op:string,proof:string,val="") {
  const service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const r=await fetch(project+"/rest/v1/rpc/dolbat_kakao_bridge",{method:"POST",headers:{
    apikey:service,Authorization:"Bearer "+service,"Content-Type":"application/json"
  },body:JSON.stringify({op,proof,val})});
  if(!r.ok)throw Error("database");
  return await r.json();
}
async function token(params:Record<string,string>) {
  const form=new URLSearchParams({...params,client_id:Deno.env.get("DOLBAT_KAKAO_REST_KEY")!});
  const secret=Deno.env.get("DOLBAT_KAKAO_CLIENT_SECRET");
  if(secret)form.set("client_secret",secret);
  const r=await fetch("https://kauth.kakao.com/oauth/token",{method:"POST",body:form});
  if(!r.ok)throw Error("token");
  const result=await r.json();
  if(!result.access_token)throw Error("token");
  return result;
}
Deno.serve(async req=>{
  try{
    const u=new URL(req.url), path=u.pathname.split("/").pop();
    if(path==="health"&&req.method==="GET")return plain("돌밭 카카오 연결 서비스");
    const key=Deno.env.get("DOLBAT_KAKAO_REST_KEY");
    if(!key)return plain("카카오 REST API 키 설정을 기다리고 있습니다.",503);
    if(path==="start"&&req.method==="GET"){
      const setup=u.searchParams.get("setup")||"";
      if(!/^[a-f0-9]{64}$/.test(setup))return plain("운영자 연결 링크를 확인해 주세요.",403);
      const state=random(), browser=random();
      if(!await bridge("begin",setup,await sha(state+browser)))return plain("운영자 연결 링크가 만료됐습니다.",403);
      const to=new URL("https://kauth.kakao.com/oauth/authorize");
      to.search=new URLSearchParams({client_id:key,redirect_uri:callback,response_type:"code",scope:"talk_message",state}).toString();
      return new Response(null,{status:302,headers:{...baseHeaders,Location:to.href,"Set-Cookie":"dolbat_oauth="+browser+"; Path=/; Max-Age=1200; Secure; HttpOnly; SameSite=Lax"}});
    }
    if(path==="callback"&&req.method==="GET"){
      const state=u.searchParams.get("state")||"", cookie=req.headers.get("Cookie")?.match(/(?:^|;\s*)dolbat_oauth=([a-f0-9]{64})(?:;|$)/)?.[1];
      if(!cookie||!/^[a-f0-9]{64}$/.test(state)||!await bridge("check_state",state+cookie))return plain("연결을 시작한 브라우저에서 다시 진행해 주세요.",403);
      const code=u.searchParams.get("code");
      if(!code)return plain("카카오 메시지 전송 동의가 완료되지 않았습니다.",400);
      const t=await token({grant_type:"authorization_code",code,redirect_uri:callback});
      if(!t.refresh_token||!(t.scope||"").split(" ").includes("talk_message"))return plain("카카오톡 메시지 전송 항목에 동의해 주세요.",403);
      if(!await bridge("connect",state+cookie,t.refresh_token))return plain("연결 시간이 만료됐습니다.",403);
      return plain("돌밭 라운지 연결이 완료됐습니다. 매일 오전 8시(한국 시간)에 나와의 채팅으로 가입 승인 대기 인원을 보냅니다.");
    }
    if(path==="send"&&req.method==="POST"){
      const proof=req.headers.get("X-Dolbat-Dispatch")||"";
      if(!/^[a-f0-9]{64}$/.test(proof))return plain("Forbidden",403);
      const job=await bridge("claim",proof);
      if(!job)return plain("No delivery",202);
      let t;
      try{t=await token({grant_type:"refresh_token",refresh_token:job.refresh});
        if(t.refresh_token)await bridge("rotate",proof,t.refresh_token);
      }catch{await bridge("finish",proof,"token_error");return plain("Token failure",502);}
      const template={object_type:"text",text:"[돌밭 라운지] "+job.day+" 가입 승인 대기 "+job.count+"명입니다.",
        link:{web_url:site,mobile_web_url:site},button_title:"돌밭 라운지 열기"};
      try{
        const r=await fetch("https://kapi.kakao.com/v2/api/talk/memo/default/send",{method:"POST",headers:{Authorization:"Bearer "+t.access_token},body:new URLSearchParams({template_object:JSON.stringify(template)})});
        const sent=r.ok&&(await r.json()).result_code===0;
        await bridge("finish",proof,sent?"sent":"send_error");
        return plain(sent?"Sent":"Kakao send failed",sent?200:502);
      }catch{await bridge("finish",proof,"delivery_unknown");return plain("Delivery unconfirmed",502);}
    }
    return plain("Not found",404);
  }catch{return plain("요청을 처리하지 못했습니다.",502);}
});
