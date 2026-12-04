"use strict";
const $=s=>document.querySelector(s);
const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const dataBlank=()=>({profiles:[],questions:[],answers:[],me:null});
let state=dataBlank(), phase="loading", failure="", status="", topic="", query="", view="", generation=0, detailVersion=0;
const modal=$("#modal"), board=$("#board");
const sections=["questions","mentors","projects","trends"];
const area=()=>location.hash.startsWith("#trends/")?"trends":sections.includes(location.hash.slice(1))?location.hash.slice(1):"questions";
const labelRole=p=>p?.role||"부원";
const directoryMember=p=>Boolean(p?.approved&&p.listed);
const directoryLabel=p=>[p.nickname,p.directory_name!==p.nickname?p.directory_name:""].filter(Boolean).join(" · ");
const person=id=>state.profiles.find(p=>p.id===id);
const nameOf=id=>person(id)?.nickname||"부원";
const day=s=>new Intl.DateTimeFormat("ko-KR",{year:"numeric",month:"short",day:"numeric",timeZone:"Asia/Seoul"}).format(new Date(s));
const norm=s=>String(s||"").normalize("NFKC").toLocaleLowerCase("ko").trim();
const button=(act,label,cls="outline",id="")=>'<button type="button" class="'+cls+'" data-act="'+act+'" data-id="'+esc(id)+'">'+label+'</button>';
const picks=(xs,chosen)=>xs.map(s=>'<option '+(s===chosen?"selected":"")+'>'+esc(s)+'</option>').join("");
const questionTopics=["자소서","면접","대회","포트폴리오","취업·진로","기타"];
function questionTopic(question){
  if(!question.field)return "미분류";
  return questionTopics.includes(question.field)?question.field:"기타";
}
function topicBadge(question){
  return '<span class="question-topic">'+esc(questionTopic(question))+'</span>';
}
function byline(post){
  if(!post.author_name)return nameOf(post.author);
  return [post.author_department,post.author_class+"학번",post.author_name].join(" · ");
}
function authorFields(){
  const mine=[...state.questions,...state.answers]
    .filter(post=>post.author===state.me.id && post.author_name && post.author_class)
    .sort((a,b)=>b.created_at.localeCompare(a.created_at))[0];
  const department=mine?.author_department || state.me.department;
  return '<fieldset class="author-fields"><legend>작성자 정보</legend>'+
    '<label>전공<input type="text" name="author_department" required placeholder="예: 기계공학과" value="'+esc(department)+'"></label>'+
    '<label>학번 (입학연도)<input name="author_class" type="text" inputmode="numeric" pattern="([0-9]{2}|(19|20)[0-9]{2})" maxlength="4" autocomplete="off" required placeholder="예: 22 또는 2022" value="'+esc(mine?.author_class)+'"></label>'+
    '<label>이름<input name="author_name" maxlength="32" autocomplete="name" required value="'+esc(mine?.author_name)+'"></label>'+
    '<small>전공·학번·이름은 게시글을 읽을 수 있는 부원에게 표시돼요.</small></fieldset>';
}
function readMajor(value){
  const major=String(value??"").trim();
  if(!major) throw Error("전공을 입력해 주세요.");
  return major;
}
function authorDetails(formData){
  const department=readMajor(formData.get("author_department"));
  const year=String(formData.get("author_class")||"").trim();
  const name=String(formData.get("author_name")||"").trim();
  if(!/^(?:[0-9]{2}|(?:19|20)[0-9]{2})$/.test(year)||!name||name.length>32)
    throw Error("전공과 학번, 이름을 확인해 주세요.");
  return {author_department:department,author_class:year.slice(-2),author_name:name};
}
const note='<p class="hint">체험용 가상 부원과 예시 글입니다. 직접 등록한 내용은 이 브라우저에만 저장돼요.</p>';
const isPhoto=s=>/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(s||"");
const photoTag=s=>isPhoto(s)?'<img class="photo" alt="게시물에 첨부한 사진" src="'+s+'">':"";
const fileInput='<label>파일 첨부 <input type="file" name="attachment"><small>파일 형식 제한 없이 한 개, 최대 12MB</small></label>';
function attachmentTag(post){
  return photoTag(post.photo)+(post.attachment_path&&post.attachment_name?
    '<button type="button" class="outline attachment-download" data-act="attachment" data-id="'+
    esc(post.attachment_path)+'" data-filename="'+esc(post.attachment_name)+'">'+esc(post.attachment_name)+' 다운로드</button>':"");
}
async function saveAttachment(source){
  const blob=await Club.download(source.dataset.id);
  const url=URL.createObjectURL(blob);
  const link=document.createElement("a");
  link.href=url;
  link.download=source.dataset.filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(()=>URL.revokeObjectURL(url),30_000);
}
function selectedAttachment(form){
  const file=form.get("attachment");
  if(!file?.name)return null;
  if(file.size>12*1024*1024)throw Error("12MB 이하의 파일을 첨부해 주세요.");
  return file;
}

let toastTimer;
function toast(msg){$("#toast").textContent=msg;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$("#toast").textContent="",3200);}
function popup(title,body){detailVersion++;$("#modal-title").textContent=title;$("#modal-body").innerHTML=body;if(!modal.open)modal.showModal();modal.scrollTop=0;}
function close(){detailVersion++;modal.close();}
$("#close").onclick=close;modal.addEventListener("click",e=>{if(e.target===modal){const r=modal.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)close();}});
function promptText(){return Club.demo?"체험 모드":state.me?.approved?state.me.nickname:Club.hasSession()?"내 가입 상태":"부원 로그인";}
async function refresh(){
  const n=++generation;
  try{const result=await Club.load();if(n!==generation)return;state=result;phase="ok";}
  catch(e){if(n!==generation)return;state=dataBlank();phase="error";failure=e.message;}
  paint();
}
function paint(){
  const next=area(), changed=next!==view;
  if(changed){status="";topic="";query="";view=next;}
  const shell=$(".page-shell"), trendsPage=$("#trendsPage");
  if(shell)shell.dataset.view=view;
  const hero=$(".hero");
  if(hero)hero.hidden=view==="projects"||view==="trends";
  board.hidden=view==="projects"||view==="trends";
  if(trendsPage)trendsPage.hidden=view!=="trends";
  const mayPost=Boolean(state.me?.approved&&!Club.demo);
  const registerButton=$("#projectRegister"), trendButton=$("#trendRegister");
  if(registerButton)registerButton.hidden=!mayPost;
  if(trendButton)trendButton.hidden=!mayPost;
  document.querySelectorAll("[data-nav]").forEach(a=>{a.classList.toggle("on",a.dataset.nav===view);if(a.dataset.nav===view)a.setAttribute("aria-current","page");else a.removeAttribute("aria-current");});
  $("#account").textContent=promptText();
  if(view==="trends")paintTrendRoute();
  else {lastTrendRoute=null; document.title=siteTitle;}
  if(board.hidden)return;
  const mentors=view==="mentors", enabled=state.me?.approved;
  const head='<div class="board-head"><div class="section-title"><h2>'+(mentors?"부원 찾기":"질문 게시판")+'</h2><span class="count" id="total"></span></div>'+(!mentors&&enabled?button("new",'<span class="ico" aria-hidden="true">＋</span> 질문하기',"solid"):"")+'</div>';
  let main;
  if(phase==="loading")main='<div class="busyline">불러오는 중…</div>';
  else if(phase==="error")main='<div class="empty"><strong>게시판을 불러오지 못했어요.</strong>'+esc(failure)+'<div>'+button("retry","다시 불러오기")+(Club.hasSession()?button("logout","로그아웃"):"")+'</div></div>';
  else if(!enabled)main='<div class="empty"><strong>'+(state.me?"부원 확인을 기다리고 있어요.":"돌밭 부원 전용 공간이에요.")+'</strong><p>'+(state.me?"승인이 끝나면 질문·답변과 부원 명단을 볼 수 있어요.":"졸업생과 재학생 모두 가입 후 참여할 수 있어요.")+'</p>'+button("account",state.me?"가입 상태 보기":"참여하기","solid")+'</div>';
  else {
    const searchBox='<label class="search"><input type="search" id="search" autocomplete="off" aria-label="검색" placeholder="'+(mentors?"본명, 닉네임, 전공, 재학·졸업, 회사 검색":"질문, 답변, 작성자 이름 검색")+'" value="'+esc(query)+'"></label>';
    const answerStatusFilter='<div class="mobile-filter-wrap"><select aria-label="답변 상태" class="mobile-filter" id="mfilter">'+picks(["전체 질문","답변 기다리는 중","답변 있음"],status||"전체 질문")+'</select></div>';
    const topicFilter='<select class="topic-filter" id="topicFilter" aria-label="질문 주제">'+
      '<option value="">전체 주제</option>'+picks([...questionTopics,"미분류"],topic)+'</select>';
    main='<div class="toolbar">'+searchBox+(mentors?"":'<div class="question-filters">'+topicFilter+answerStatusFilter+'</div>')+'</div><div id="results"></div>';
  }
  const stats=!mentors&&enabled?'<section class="sidecard statuscard"><h3>답변 상태</h3><div class="sidelist" id="slist"></div></section>':"";
  const aside='<aside>'+stats+'<section class="sidecard moss"><h3>'+(mentors?"부원에게 물어보세요":"어떤 부원에게 물어볼까요?")+'</h3><p>'+(mentors?"내 정보 수정에서 프로필 표시를 켜면 다른 부원이 나를 찾아 질문할 수 있어요.":"재학생과 졸업생의 소개를 읽고 궁금한 점을 물어보세요.")+'</p>'+(mentors?button("questions","질문 게시판 보기","linkbtn"):button("mentors","부원 목록 보기","linkbtn"))+'</section>'+(Club.demo?'<p class="notice">체험 모드 · 예시 데이터<br>작성한 내용은 이 브라우저에만 저장돼요.</p>':"")+'</aside>';
  board.innerHTML=head+'<div class="layout"><section class="panel">'+main+'</section>'+aside+'</div>';
  if(enabled&&phase==="ok") results();
}
function results(){
  const root=$("#results");if(!root)return;
  const words=norm(query).split(/\s+/).filter(Boolean);
  const match=s=>words.every(w=>norm(s).includes(w));
  if(view==="mentors"){
    const list=state.profiles.filter(p=>directoryMember(p)&&match([p.nickname,p.directory_name,p.role,p.department,p.employment?.company,p.employment?.industry,p.bio].join(" ")));
    $("#total").textContent=list.length+"명";root.innerHTML=list.length?'<div class="mentor-grid">'+list.map(p=>'<button class="mentor" data-act="profile" data-id="'+esc(p.id)+'"><div class="personline"><span class="avatar">'+esc(p.nickname[0])+'</span><div><h3>'+esc(directoryLabel(p))+'</h3><span class="meta">'+esc([p.role,p.department].filter(Boolean).join(' · '))+'</span></div></div>'+employmentSummary(p)+'<p>'+esc(p.bio||"질문을 기다리고 있어요.")+'</p></button>').join("")+'</div>':emptyResults();return;
  }
  const grouped=new Map();for(const a of state.answers){if(!grouped.has(a.question_id))grouped.set(a.question_id,[]);grouped.get(a.question_id).push(a);}
  const base=state.questions.filter(q=>
    (!topic||questionTopic(q)===topic)&&match([q.title,questionTopic(q),q.body,q.author_name,...(grouped.get(q.id)||[]).map(a=>[a.author_name,a.body].join(" "))].join(" "))
  );
  const answered=base.filter(q=>grouped.has(q.id)).length;
  const opts=[["전체 질문",base.length],["답변 기다리는 중",base.length-answered],["답변 있음",answered]];
  $("#slist").innerHTML=opts.map(([s,n])=>button("status",esc(s)+"<b>"+n+"</b>","filter"+((status||"전체 질문")===s?" active":""),s)).join("");
  const filtered=base.filter(q=>!status||status==="전체 질문"||(status==="답변 있음")===grouped.has(q.id)).sort((a,b)=>b.created_at.localeCompare(a.created_at));
  $("#total").textContent=filtered.length+"개";root.innerHTML=filtered.length?filtered.map(q=>{
    const n=grouped.get(q.id)?.length||0;
    return '<button class="row" data-act="read" data-id="'+esc(q.id)+'"><div class="labelrow">'+topicBadge(q)+'<span class="status '+(n?"":"wait")+'">'+(n?"답변 있음":"답변 기다리는 중")+'</span></div><h3>'+esc(q.title)+'</h3><div class="meta"><span>'+esc(byline(q))+'</span><span>·</span><time>'+day(q.created_at)+'</time><span class="answer-count">답변 '+n+'</span></div></button>';
  }).join(""):emptyResults();
}
function emptyResults(){return '<div class="empty"><strong>표시할 결과가 없어요.</strong>다른 검색어로 찾아보세요.</div>';}
function formRun(form,task){
  form.onsubmit=async e=>{e.preventDefault();if(form.dataset.busy)return;const submit=form.querySelector("[type=submit]"),error=form.querySelector(".error");form.dataset.busy="1";submit.disabled=true;error.textContent="";
    try{await task(new FormData(form));}catch(err){error.textContent=err.message||"저장하지 못했어요. 다시 시도해 주세요.";}
    finally{submit.disabled=false;delete form.dataset.busy;}};
}
async function toPhoto(file){
  if(!file?.size||!["image/jpeg","image/png","image/webp"].includes(file.type))return null;
  const img=new Image(),u=URL.createObjectURL(file);try{
    img.src=u;await img.decode();const scale=Math.min(1,1200/Math.max(img.width,img.height)),c=document.createElement("canvas");c.width=Math.max(1,Math.round(img.width*scale));c.height=Math.max(1,Math.round(img.height*scale));const ctx=c.getContext("2d");
    if(!ctx)throw Error("사진을 읽을 수 없어요.");ctx.fillStyle="white";ctx.fillRect(0,0,c.width,c.height);ctx.drawImage(img,0,0,c.width,c.height);
    for(const q of [.82,.65,.45,.3]){const d=c.toDataURL("image/jpeg",q);if(d.length<=650000)return d;}
    throw Error("사진을 더 작은 크기로 선택해 주세요.");
  }catch{return null;}finally{URL.revokeObjectURL(u);}
}
const errSlot='<p class="error" role="alert"></p>';
let projectCursor=null;
let projectsLoading=null;
function canonicalRepo(value){
  let uri;
  try{uri=new URL(value.trim());}catch{return null;}
  if(uri.origin!=="https://github.com"||uri.username||uri.password)return null;
  const path=uri.pathname.replace(/\/$/,"").replace(/\.git$/i,"");
  if(!/^\/[A-Za-z0-9-]{1,39}\/[A-Za-z0-9_.-]{1,100}$/.test(path))return null;
  return uri.origin+path;
}
function memberProjectCard(project){
  const repo=canonicalRepo(project.repository_url);
  if(!repo)return "";
  const image=isPhoto(project.image)?'<img class="project-cover" loading="lazy" alt="" src="'+project.image+'">':"";
  return '<li class="competition-card">'+image+'<h3>'+esc(project.title)+'</h3>'+
    '<p class="project-description">'+esc(project.description)+'</p>'+
    '<a href="'+esc(repo)+'" target="_blank" rel="noopener noreferrer">GitHub · '+esc(repo.split("/").pop())+'</a></li>';
}
async function loadProjects(reset=false){
  const list=$("#memberProjects"), more=$("#projectMore"), status=$("#projectStatus");
  if(!list||Club.demo||!Club.ready)return;
  if(projectsLoading){
    if(!reset)return;
    await projectsLoading.catch(()=>{});
    return loadProjects(true);
  }
  projectsLoading=Club.projects(reset?null:projectCursor);
  more.disabled=true;
  try{
    const batch=await projectsLoading;
    more.textContent="프로젝트 더 보기";
    if(reset)list.innerHTML="";
    list.insertAdjacentHTML("beforeend",batch.map(memberProjectCard).join(""));
    list.hidden=!list.childElementCount;
    projectCursor=batch[batch.length-1]||null;
    more.hidden=batch.length<6;
    status.hidden=true;
  }catch{
    status.textContent="부원이 등록한 프로젝트를 불러오지 못했어요.";
    status.hidden=false;
    more.textContent="다시 불러오기";
    more.hidden=false;
  }finally{
    more.disabled=false;
    projectsLoading=null;
  }
}
function projectForm(){
  if(Club.demo||!state.me?.approved)return;
  const id=crypto.randomUUID();
  popup("프로젝트 등록",'<form class="form" id="projectForm">'+
    '<p class="hint">등록한 링크, 설명, 이미지는 누구나 볼 수 있어요. 공개 GitHub 저장소를 등록해 주세요.</p>'+
    '<label>프로젝트 제목<input name="title" maxlength="100" required></label>'+
    '<label>GitHub 저장소 주소<input type="url" name="repository" placeholder="https://github.com/계정/저장소" required></label>'+
    '<label>프로젝트 설명<textarea name="description" maxlength="700" required></textarea></label>'+
    '<label>대표 이미지 (선택)<input type="file" name="image" accept="image/jpeg,image/png,image/webp"><small>JPG·PNG·WebP 한 장, 최대 12MB</small></label>'+
    errSlot+'<button type="submit" class="solid">등록</button></form>');
  formRun($("#projectForm"),async f=>{
    const title=f.get("title").trim(), description=f.get("description").trim(), repo=canonicalRepo(f.get("repository"));
    if(!title||!description)throw Error("프로젝트 제목과 설명을 입력해 주세요.");
    if(!repo)throw Error("https://github.com/계정/저장소 형식으로 입력해 주세요.");
    const seeded=[...document.querySelectorAll("[data-project-repo]")].some(a=>a.href.toLowerCase()===repo.toLowerCase());
    if(seeded)throw Error("이미 등록된 GitHub 저장소예요.");
    const file=f.get("image");
    let image=null;
    if(file?.name){
      if(file.size>12*1024*1024)throw Error("12MB 이하의 이미지를 골라 주세요.");
      image=await toPhoto(file);
      if(!image)throw Error("JPG, PNG 또는 WebP 이미지를 골라 주세요.");
    }
    await Club.registerProject({id,title,repository_url:repo,description,image});
    close();
    await loadProjects(true);
    toast("프로젝트를 등록했어요.");
  });
}
const trendCategories=["논문·연구","기술 트렌드","개발 도구","기타"];
const siteTitle=document.title;
let trendCursor=null, trendRequest=null, lastTrendRoute=null, readerVersion=0;
function trendSource(value){
  try{
    const url=new URL(value.trim());
    if(url.protocol==="https:"&&!url.username&&!url.password&&url.href.length<=2048)return url;
  }catch{}
  return null;
}
function trendBlocks(value){
  return String(value||"").trim().split(/\r?\n\s*\r?\n/).map(s=>s.trim()).filter(Boolean);
}
function trendMedia(block, source){
  const match=block.match(/^(!?)\[([^\]\n]+)\]\((https:\/\/[^\s)]+)\)$/);
  if(!match)return null;
  const url=trendSource(match[3]);
  if(!url)return null;
  const trusted=url.origin===source?.origin || url.origin==="https://arxiv.org";
  if(match[1]&&!trusted)return null;
  const kind=match[1]?"image":(trusted&&url.pathname.endsWith(".mp4")?"video":"link");
  return {kind,href:esc(url.href),label:esc(match[2])};
}
function trendTable(block){
  const rows=block.split("\n").map(line=>line.trim().split("|").slice(1,-1).map(v=>v.trim()));
  const [head,separator,...body]=rows;
  if(!body.length||!head.length||rows.some(row=>row.length!==head.length)||!separator.every(s=>/^-{3,}$/.test(s)))return "";
  return '<div class="research-table"><table><thead><tr>'+head.map(v=>'<th scope="col">'+esc(v)+'</th>').join("")+'</tr></thead><tbody>'+
    body.map(row=>'<tr>'+row.map((v,i)=>i===0?'<th scope="row">'+esc(v)+'</th>':'<td>'+esc(v)+'</td>').join("")+'</tr>').join("")+'</tbody></table></div>';
}
function trendBody(summary, source){
  return trendBlocks(summary).map(block=>{
    if(block.startsWith("## "))return '<h2>'+esc(block.slice(3))+'</h2>';
    if(block.startsWith("|")){
      const table=trendTable(block);
      if(table)return table;
    }
    const media=trendMedia(block,source);
    if(!media)return '<p class="project-description">'+esc(block)+'</p>';
    const {kind,href,label}=media;
    if(kind==="link")return '<p><a href="'+href+'" target="_blank" rel="noopener noreferrer">'+label+' ↗</a></p>';
    const visual=kind==="video"
      ? '<video controls playsinline preload="metadata" aria-label="'+label+'" src="'+href+'"></video>'
      : '<a href="'+href+'" target="_blank" rel="noopener noreferrer"><img src="'+href+'" alt="'+label+'" loading="lazy" referrerpolicy="no-referrer"></a>';
    const direct=kind==="video"?' <a href="'+href+'" target="_blank" rel="noopener noreferrer">영상 원본 ↗</a>':"";
    return '<figure class="trend-figure">'+visual+'<figcaption>'+label+direct+'</figcaption></figure>';
  }).join("");
}
function trendMeta(post){
  return '<div class="labelrow"><span class="question-topic">'+esc(post.category)+'</span><time class="meta" datetime="'+esc(post.created_at)+'">'+day(post.created_at)+'</time></div>';
}
function trendCard(post){
  const blocks=trendBlocks(post.summary), source=trendSource(post.source_url);
  const cover=blocks.map(b=>trendMedia(b,source)).find(m=>m?.kind==="image");
  const intro=blocks.find(b=>!trendMedia(b,source)&&!b.startsWith("## ")&&!b.startsWith("|"))||"";
  return '<a class="trend-preview" href="#trends/'+encodeURIComponent(post.id)+'">'+
    (cover?'<img class="trend-cover" alt="" loading="lazy" referrerpolicy="no-referrer" src="'+cover.href+'">':"")+
    '<div class="trend-preview-copy">'+trendMeta(post)+'<h2>'+esc(post.title)+'</h2><p>'+esc(intro)+'</p></div></a>';
}
function paintTrendRoute(){
  const route=location.hash;
  if(route===lastTrendRoute)return;
  const version=++readerVersion, detail=route.startsWith("#trends/");
  lastTrendRoute=route;
  $(".page-shell").toggleAttribute("data-reading",detail);
  $("#trendIndex").hidden=detail;
  $("#trendReader").hidden=!detail;
  $("#trendsPage").setAttribute("aria-label","연구·트렌드");
  $("#trendsPage").removeAttribute("aria-labelledby");
  document.title=siteTitle;
  if(!detail){if(!$("#trendList").childElementCount)loadTrends(true);return;}
  readTrend(route.slice(8),version);
}
async function readTrend(id,version){
  const panel=$("#trendArticle");
  panel.innerHTML='<p class="hint">글을 불러오는 중이에요.</p>';
  try{
    const valid=/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id);
    const post=valid&&!Club.demo?await Club.trendById(id):null;
    if(version!==readerVersion||location.hash!=="#trends/"+id)return;
    if(!post){panel.innerHTML='<p class="hint">이 주소에서 글을 찾을 수 없어요.</p>';return;}
    const source=trendSource(post.source_url);
    document.title=post.title+" · 돌밭 라운지";
    panel.innerHTML=trendMeta(post)+'<h1 tabindex="-1">'+esc(post.title)+'</h1>'+
      trendBody(post.summary,source)+trendBody(post.article_body,source)+
      (source?'<p class="reader-source"><a href="'+esc(source.href)+'" target="_blank" rel="noopener noreferrer">연구팀 원문 · '+esc(source.hostname)+' ↗</a></p>':"");
    panel.querySelector("h1").focus({preventScroll:true});
  }catch{
    if(version===readerVersion&&location.hash==="#trends/"+id)panel.innerHTML='<p class="hint">글을 불러오지 못했어요.</p>'+button("retryTrend","다시 불러오기");
  }
}
async function loadTrends(reset=false){
  const list=$("#trendList"), message=$("#trendStatus"), more=$("#trendMore");
  if(!list)return;
  if(trendRequest){
    if(!reset)return;
    await trendRequest.catch(()=>{});
    return loadTrends(true);
  }
  trendRequest=Club.demo?Promise.resolve([]):Club.trends(reset?null:trendCursor);
  more.disabled=true;
  if(reset){
    message.hidden=false;
    message.textContent="소식을 불러오는 중이에요.";
  }
  try{
    const posts=await trendRequest;
    if(reset)list.innerHTML="";
    list.insertAdjacentHTML("beforeend",posts.map(trendCard).join(""));
    trendCursor=posts[posts.length-1]||null;
    more.hidden=posts.length<10;
    more.textContent="소식 더 보기";
    message.hidden=Boolean(list.childElementCount);
    message.textContent="아직 공유된 소식이 없어요.";
  }catch{
    message.hidden=false;
    message.textContent="소식을 불러오지 못했어요.";
    more.hidden=false;
    more.textContent="다시 불러오기";
  }finally{
    trendRequest=null;
    more.disabled=false;
  }
}
function trendForm(){
  if(Club.demo||!state.me?.approved)return;
  const id=crypto.randomUUID();
  popup("연구·트렌드 공유",'<form class="form" id="trendForm">'+
    '<p class="hint">공유한 제목, 소개, 링크는 누구나 볼 수 있어요.</p>'+
    '<label>제목<input name="title" maxlength="120" required></label>'+
    '<label>분류<select name="category" required><option value="">분류 선택</option>'+picks(trendCategories)+'</select></label>'+
    '<label>원문 링크<input type="url" name="source" maxlength="2048" placeholder="https://…" required></label>'+
    '<label>소개<textarea name="summary" maxlength="1500" required placeholder="무엇이 새롭고 왜 읽어볼 만한지 적어 주세요."></textarea></label>'+
    '<label>상세 본문 (선택)<textarea name="article_body" maxlength="12000" placeholder="소개에 덧붙일 내용을 적어 주세요."></textarea></label>'+
    errSlot+'<button type="submit" class="solid">공유</button></form>');
  formRun($("#trendForm"),async f=>{
    const title=f.get("title").trim(), summary=f.get("summary").trim(), category=f.get("category");
    const source=trendSource(f.get("source"));
    if(!title||!summary||!trendCategories.includes(category))throw Error("제목, 분류, 소개를 확인해 주세요.");
    if(!source)throw Error("https://로 시작하는 원문 링크를 입력해 주세요.");
    await Club.registerTrend({id,title,summary,category,article_body:f.get("article_body").trim()||null,source_url:source.href});
    close();
    await loadTrends(true);
    toast("연구·트렌드에 소식을 공유했어요.");
  });
}
function employmentSummary(profile){
  const job=profile.employment;
  if(!job?.company && !job?.industry)return "";
  const fact=(label,value)=>value?'<div><dt>'+label+'</dt><dd>'+esc(value)+'</dd></div>':"";
  return '<dl class="employment-summary">'+fact("근무 회사",job.company)+fact("업종",job.industry)+'</dl>';
}
function workFields(profile={}, signup=false){
  const job=profile.employment || {};
  const fieldStatus=signup?" (필수)":" (선택)";
  const companyHint=signup?"예: 회사명 또는 미취업":"회사명 입력";
  const industryHint=signup?"예: 자동차 부품 제조 또는 해당 없음":"예: 자동차 부품 제조";
  return '<label>근무 회사'+fieldStatus+'<input type="text" name="company" maxlength="160" placeholder="'+companyHint+'" value="'+esc(job.company)+'"></label>'+
    '<label>업종'+fieldStatus+'<select id="industryChoice" name="industry_choice"><option value="">직접 입력</option></select></label>'+
    '<label id="industryManual">업종 직접 입력<input type="text" name="industry" maxlength="160" placeholder="'+industryHint+'" value="'+esc(job.industry)+'"></label>'+
    '<small>승인된 졸업생이 적은 업종명은 가입할 때 선택지로 제공돼요.</small>';
}
function visibilityField(me){
  return '<label class="tick"><input type="checkbox" name="listed"'+(me.listed?' checked':'')+'> 부원 찾기에 내 프로필 표시 · 지정 질문 받기</label>'+
    '<small>승인된 부원이 닉네임과 소개를 볼 수 있어요. 졸업생은 회사와 업종도 표시돼요.</small>'+
    '<label class="tick"><input type="checkbox" name="name_searchable"'+(me.name_searchable?' checked':'')+'> 부원 찾기에서 내 본명 표시 및 검색 허용</label>';
}
async function wireIndustry(onChange=()=>{}){
  const choice=$("#industryChoice"), manual=$("#industryManual");
  choice.onchange=()=>{manual.hidden=Boolean(choice.value);onChange();};
  try{
    const labels=await Club.industries();
    if(!choice.isConnected)return;
    const unique=new Map();
    for(const label of labels){
      const key=norm(label).replace(/\s+/g," ");
      if(key&&!unique.has(key))unique.set(key,label);
    }
    for(const label of [...unique.values()].sort((a,b)=>a.localeCompare(b,"ko")))choice.add(new Option(label,label));
  }catch{ /* Direct entry remains available when suggestions cannot load. */ }
}
function workValues(form){
  return {company:form.get("company").trim(),industry:(form.get("industry_choice")||form.get("industry")).trim()};
}
async function editProfile(){
  if(!state.me)return;
  const version=detailVersion, me=state.me;
  const name=await Club.ownMemberName();
  if(!modal.open||detailVersion!==version||me.id!==state.me?.id)return;
  profileForm({...me,member_name:name});
}
function activitySections(){
  if(!state.me?.approved)return "";
  const id=state.me.id;
  const answeredIds=new Set(state.answers.filter(answer=>answer.author===id).map(answer=>answer.question_id));
  const questionLists=[
    ["내 질문",state.questions.filter(question=>question.author===id),"작성한 질문이 없어요."],
    ["내가 답변한 질문",state.questions.filter(question=>answeredIds.has(question.id)),"답변을 남긴 질문이 없어요."]
  ];
  return questionLists.map(([label,questions,empty])=>
    '<section class="profile-activity"><h3>'+label+' <span class="count">'+questions.length+'</span></h3>'+
    (questions.length?
      '<ul>'+questions.sort((a,b)=>b.created_at.localeCompare(a.created_at)).map(q=>
        '<li>'+button("read",topicBadge(q)+' <span>'+esc(q.title)+'</span>',"outline activity-question",q.id)+'</li>'
      ).join("")+'</ul>':'<p class="dim">'+empty+'</p>')+'</section>'
  ).join("");
}
function confirmQuestionDelete(id){
  if(!state.me?.approved||state.questions.find(q=>q.id===id)?.author!==state.me.id)return;
  popup("질문을 삭제할까요?",'<p>이 질문과 연결된 답변, 첨부파일이 게시판에서 함께 내려갑니다.</p>'+
    '<div class="chips">'+button("read","취소","outline",id)+button("deleteQuestion","질문 삭제","danger",id)+'</div>');
}
async function deleteQuestion(id){
  const version=detailVersion;
  await Club.deleteQuestion(id);
  generation++;
  state.questions=state.questions.filter(q=>q.id!==id);
  state.answers=state.answers.filter(a=>a.question_id!==id);
  if(modal.open&&version===detailVersion)close();
  paint();
  toast("질문을 삭제했어요.");
}
function account(){
  const editButton=state.me?button("editProfile","내 정보 수정"):"";
  if(Club.demo){popup("체험할 부원 선택",note+'<div class="chips">'+button("role","재학생으로 체험",Club.role()==="visitor"?"solid":"outline","visitor")+button("role","졸업생으로 체험",Club.role()==="grad"?"solid":"outline","grad")+editButton+'</div>'+activitySections());return;}
  if(!Club.ready){popup("부원 로그인",'<p class="hint">운영 서버 연결을 준비 중이에요.</p>');return;}
  if(!Club.hasSession()){login();return;}
  if(!state.me){profileForm();return;}
  popup(state.me.approved?"내 프로필":"내 가입 상태",'<p class="hint">'+(state.me.approved?"승인된 돌밭 부원이에요.":"운영진이 부원 여부를 확인하고 있어요. 승인 후 이 화면에서 상태를 새로 확인할 수 있어요.")+'</p><p>'+esc(state.me.nickname)+' · '+esc([state.me.department,state.me.role].filter(Boolean).join(' · '))+'</p><div class="chips">'+editButton+button("check","상태 새로고침")+button("logout","로그아웃")+'</div>'+activitySections());
}
function login(isNew=false){
  const title=isNew?"부원 계정 만들기":"부원 로그인";
  popup(title,'<form class="form" id="login"><p class="dim">'+(isNew?"부원 확인에 사용할 계정을 만들어 주세요.":"가입할 때 만든 돌밭 아이디로 로그인해 주세요.")+'</p><label>돌밭 아이디<input required name="handle" autocomplete="username" pattern="[a-z0-9_]{3,24}" maxlength="24" autocapitalize="none" spellcheck="false" placeholder="영문 소문자, 숫자, 밑줄 3~24자"></label><label>비밀번호<input required type="password" name="password" autocomplete="'+(isNew?"new-password":"current-password")+'"></label>'+errSlot+'<button type="submit" class="solid">'+(isNew?"계정 만들기":"로그인")+'</button></form>'+button(isNew?"login":"enroll",isNew?"이미 계정이 있어요":"처음 방문하셨나요? 부원 가입","switch"));
  formRun($("#login"),async f=>{const handle=f.get("handle").trim().toLowerCase(),password=f.get("password");
    try {
      await Club.authenticate(handle,password,isNew);
    } catch(e) {
      if(e.code==="invalid_credentials") throw Error("아이디와 비밀번호를 확인해 주세요.");
      throw e;
    }
    await refresh();if(phase==="error")throw Error(failure);if(state.me?.approved)close();else account();
  });
}
function profileForm(profile){
  const editing=Boolean(profile), me=profile||{listed:true,name_searchable:true};
  const note=editing?"":"<p class='dim'>운영진이 부원 여부를 확인한 뒤 게시판이 열려요.</p>";
  const bio='<label>한 줄 소개<input name="bio" maxlength="160" value="'+esc(me.bio)+'"></label>';
  popup(editing?"내 정보 수정":"돌밭 부원 가입 신청",'<form class="form" id="memberForm">'+note+
    '<label>부원 확인용 이름<input name="member_name" maxlength="32" required value="'+esc(me.member_name)+'"><small>본명 검색을 허용하면 승인된 부원에게도 표시됩니다.</small></label>'+
    '<label>게시판 닉네임<input name="nickname" maxlength="20" required value="'+esc(me.nickname)+'"></label>'+
    '<label>구분<select name="role">'+picks(["재학생","졸업생"],me.role)+'</select></label>'+
    '<label>전공<input name="department" required placeholder="예: 기계공학과" value="'+esc(me.department)+'"></label>'+
    bio+'<div id="mentorOpt" class="work-fields" hidden>'+workFields(me,!editing)+'</div>'+visibilityField(me)+
    (me.role==="졸업생"?'<small id="studentChange" hidden>재학생으로 저장하면 근무 정보가 삭제됩니다.</small>':"")+
    errSlot+'<button type="submit" class="solid">'+(editing?"변경사항 저장":"가입 신청")+'</button></form>'+
    (editing?button("account","취소","switch"):button("logout","로그아웃","switch")));
  const form=$("#memberForm");
  function syncWorkRequirements(){
    const graduate=form.elements.role.value==="졸업생";
    $("#mentorOpt").hidden=!graduate;
    if($("#studentChange"))$("#studentChange").hidden=graduate;
    form.elements.company.required=graduate&&!editing;
    form.elements.industry.required=graduate&&!editing&&!form.elements.industry_choice.value;
  }
  function syncDirectory(){form.elements.name_searchable.disabled=!form.elements.listed.checked;}
  form.elements.listed.onchange=syncDirectory;
  syncDirectory();
  form.elements.role.onchange=syncWorkRequirements;
  wireIndustry(syncWorkRequirements);
  syncWorkRequirements();
  formRun(form,async f=>{
    const role=f.get("role"), graduate=role==="졸업생";
    const work=graduate?workValues(f):{company:"",industry:""};
    if(!editing&&graduate&&(!work.company||!work.industry))throw Error("근무 회사와 업종을 입력해 주세요.");
    const nickname=f.get("nickname").trim(), member_name=f.get("member_name").trim();
    if(!nickname||!member_name)throw Error("이름과 닉네임을 입력해 주세요.");
    const values={nickname,member_name,role,department:readMajor(f.get("department")),
      bio:f.get("bio").trim(),listed:f.has("listed"),name_searchable:f.has("listed")&&f.has("name_searchable"),...work};
    if(editing)await Club.updateProfile(values);
    else await Club.join(values);
    await refresh();
    if(phase==="error")throw Error("저장한 정보를 다시 불러와 주세요.");
    account();
    if(editing)toast("내 정보를 저장했어요.");
  });
}
function compose(target=""){
  if(!state.me?.approved)return account();
  const id=crypto.randomUUID();
  const recipients=state.profiles.filter(directoryMember);
  const targetField='<label>질문 대상<select name="target"><option value="">전체 부원</option>'+
    recipients.map(p=>'<option value="'+esc(p.id)+'"'+(p.id===target?' selected':'')+'>'+esc([directoryLabel(p),p.role,p.department].filter(Boolean).join(' · '))+'</option>').join("")+
    '</select></label><small>대상을 지정해도 승인된 부원 모두가 읽고 답할 수 있어요.</small>';
  const topicField='<label>질문 주제<select name="field" required><option value="">주제 선택</option>'+picks(questionTopics)+'</select></label>';
  popup("질문하기",'<form class="form" id="ask">'+authorFields()+targetField+topicField+'<label>제목<input name="title" maxlength="120" minlength="2" placeholder="어떤 점이 궁금한가요?" required></label><div class="related" id="related"></div><label>질문 내용<textarea name="body" maxlength="5000" required placeholder="상황과 이미 시도해 본 내용을 알려 주세요."></textarea></label>'+fileInput+errSlot+'<button class="solid" type="submit">질문 등록</button></form>');
  const form=$("#ask");form.elements.title.oninput=e=>{const terms=norm(e.target.value).split(/\s+/).filter(x=>x.length>1);const hits=terms.length?state.questions.map(q=>[q,terms.filter(t=>norm(q.title+" "+q.body).includes(t)).length]).filter(([,score])=>score).sort((a,b)=>b[1]-a[1]).slice(0,3):[];$("#related").innerHTML=hits.length?"비슷한 질문"+hits.map(([q])=>'<details><summary>'+esc(q.title)+'</summary><p class="meta">'+esc(byline(q))+'</p><p>'+esc(q.body)+'</p>'+state.answers.filter(a=>a.question_id===q.id).map(a=>'<p><b>답변</b> '+esc(byline(a))+'</p><p>'+esc(a.body)+'</p>').join("")+'</details>').join(""):"";};
  formRun(form,async f=>{const title=f.get("title").trim(),body=f.get("body").trim();if(title.length<2||!body)throw Error("제목과 질문 내용을 입력해 주세요.");
    const field=f.get("field");
    if(!questionTopics.includes(field))throw Error("질문 주제를 선택해 주세요.");
    const file=selectedAttachment(f);
    await Club.put("questions",{id,field,author:state.me.id,...authorDetails(f),target:f.get("target")||null,title,body,photo:await toPhoto(file),created_at:new Date().toISOString()},file);
    query="";status="";topic="";if(area()!=="questions")location.hash="questions";await refresh();if(phase==="error")throw Error("저장 후 게시판을 다시 불러오지 못했어요. 화면을 새로고침해 주세요.");await read(id);});
}
async function read(id){
  popup("질문 보기",'<p class="dim">질문을 불러오는 중…</p>');const version=detailVersion;
  try{
    const {q,a}=await Club.details(id,state);if(!modal.open||version!==detailVersion)return;if(!q)throw Error("질문을 찾을 수 없어요.");
    a.sort((x,y)=>x.created_at.localeCompare(y.created_at));
    const replyHTML=a.map(r=>'<article class="reply"><div class="meta"><strong>'+esc(byline(r))+'</strong><span>'+esc(labelRole(person(r.author)))+'</span><span>·</span>'+day(r.created_at)+'</div><p class="article">'+esc(r.body)+'</p>'+attachmentTag(r)+'</article>').join("");
    const deleteButton=q.author===state.me?.id?button("confirmDelete","질문 삭제","outline danger",q.id):"";
    popup(q.title,'<div class="labelrow">'+topicBadge(q)+'<span class="meta">'+esc(byline(q))+' · '+day(q.created_at)+'</span></div>'+(q.target?'<p class="notice">'+esc(nameOf(q.target))+' 님에게 보낸 질문</p>':"")+'<p class="article">'+esc(q.body)+'</p>'+attachmentTag(q)+deleteButton+'<section class="replies"><h3>답변 '+a.length+'</h3>'+(replyHTML||'<p class="dim">첫 답변을 기다리고 있어요.</p>')+'</section><form class="form detail-form" id="reply">'+authorFields()+'<label>답변 남기기<textarea maxlength="5000" name="body" required placeholder="질문한 부원에게 도움이 될 경험을 들려주세요."></textarea></label>'+fileInput+errSlot+'<button type="submit" class="solid">답변 등록</button></form>');
    const aid=crypto.randomUUID();formRun($("#reply"),async f=>{const body=f.get("body").trim();if(!body)throw Error("답변 내용을 입력해 주세요.");const file=selectedAttachment(f);await Club.put("answers",{id:aid,question_id:id,author:state.me.id,...authorDetails(f),body,photo:await toPhoto(file),created_at:new Date().toISOString()},file);await refresh();if(phase==="error")throw Error("저장 후 목록을 다시 불러오지 못했어요.");await read(id);});
  }catch(e){if(modal.open&&version===detailVersion)popup("질문 보기",'<p class="error">'+esc(e.message)+'</p>');}
}
function profile(id){const p=person(id);if(!directoryMember(p)||!state.me?.approved)return;popup(directoryLabel(p),'<div class="labelrow"><span class="meta">'+esc([p.department,p.role].filter(Boolean).join(" · "))+'</span></div>'+employmentSummary(p)+'<p class="article">'+esc(p.bio||"질문을 기다리고 있어요.")+'</p>'+button("new","이 부원에게 질문하기","solid",p.id));}
document.addEventListener("click",async e=>{const b=e.target.closest("[data-act]");if(!b)return;const act=b.dataset.act,id=b.dataset.id;try{switch(act){
  case "retryTrend":lastTrendRoute=null;paintTrendRoute();break;
  case "registerTrend":trendForm();break;
  case "moreTrends":await loadTrends(!$("#trendList").childElementCount);break;
  case "registerProject":projectForm();break;
  case "moreProjects":$("#projectMore").textContent="프로젝트 더 보기";await loadProjects();break;
  case "confirmDelete":confirmQuestionDelete(id);break;
  case "deleteQuestion":b.disabled=true;try{await deleteQuestion(id);}finally{b.disabled=false;}break;
  case "attachment":b.disabled=true;try{await saveAttachment(b);}finally{b.disabled=false;}break;
  case "editProfile":await editProfile();break;case "profile":profile(id);break;case "read":await read(id);break;case "new":compose(id);break;
  case "status":status=id;paint();break;
  case "mentors":case "questions":location.hash=act;break;
  case "retry":await refresh();break;case "account":account();break;case "login":login();break;case "enroll":login(true);break;
  case "check":close();await refresh();break;case "logout":try{await Club.logout();}finally{if(modal.open)close();await refresh();}break;
  case "role":Club.setRole(id);close();await refresh();toast(promptText()+" · "+state.me.role);break;}
}catch(err){toast(err.message);}});
board.addEventListener("input",e=>{if(e.target.id==="search"){query=e.target.value;results();}});
board.addEventListener("change",e=>{
  if(e.target.id==="mfilter"){status=e.target.value;results();}
  if(e.target.id==="topicFilter"){topic=e.target.value;results();}
});
$("#about").onclick=()=>popup("이용 안내",'<p class="article">돌밭(DOLBAT)은 건국대학교 공과대학에서 로봇을 만드는 학술 동아리예요. 이곳에서는 기계공학과와 전자전기공학과 재학생·졸업생에게 제작 경험이나 진로에 대해 물어볼 수 있어요.</p><p class="article">동문 근황과 대회·수상 소식은 <a href="https://cafe.naver.com/dolbat1998" target="_blank" rel="noopener noreferrer">네이버 카페</a>에서, 동아리 활동 사진은 <a href="https://www.instagram.com/dolbat_ku/" target="_blank" rel="noopener noreferrer">인스타그램 @dolbat_ku</a>에서 볼 수 있어요.</p><p class="hint">부원을 지정한 질문도 승인된 부원 모두가 볼 수 있어요. 인물 사진이나 동아리 밖의 자료는 공유할 수 있는지 먼저 확인해 주세요.</p>'+(Club.demo?note:""));
$("#account").onclick=account;window.addEventListener("hashchange",()=>{paint();window.scrollTo(0,0);});window.addEventListener("focus",()=>{if(!modal.open&&phase==="ok"&&!Club.demo)refresh();});
paint();refresh();loadProjects();

