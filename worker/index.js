import {authRoute,avatar,fail,identity,json} from './auth.js';
import {api,teamAvatar} from './api.js';
import {livechatRoute} from './livechat.js';
import {uploadRoute} from './uploads.js';
import {loadMaintenance,phaseOf} from './maintenance.js';
import {googleRoute} from './google_login.js';
import {facebookRoute} from './facebook_login.js';
import {accountRoute} from './account.js';
const pages={'/':'index.html','/index.html':'index.html','/news':'news.html','/news.html':'news.html','/heroes':'heroes.html','/heroes.html':'heroes.html','/creators':'creators.html','/creators.html':'creators.html','/staff':'staff.html','/staff.html':'staff.html','/contact':'contact.html','/contact.html':'contact.html','/login':'login.html','/login.html':'login.html','/profile':'profile.html','/profile.html':'profile.html','/settings':'settings.html','/settings.html':'settings.html','/legal/terms':'legal/terms.html','/legal/terms.html':'legal/terms.html','/legal/privacy':'legal/privacy.html','/legal/privacy.html':'legal/privacy.html','/admin':'admin/index.html','/admin/':'admin/index.html','/admin/index.html':'admin/index.html'};
const mime={html:'text/html; charset=utf-8',css:'text/css; charset=utf-8',js:'text/javascript; charset=utf-8',webp:'image/webp',png:'image/png',svg:'image/svg+xml',ico:'image/x-icon'};
function secure(response) {const r=new Response(response.body,response);r.headers.set('Content-Security-Policy',"default-src 'none'; script-src 'self' https://challenges.cloudflare.com; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' blob: https://cdn.discordapp.com; connect-src 'self' https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; object-src 'none'; upgrade-insecure-requests");r.headers.set('X-Content-Type-Options','nosniff');r.headers.set('Referrer-Policy','strict-origin-when-cross-origin');r.headers.set('Permissions-Policy','camera=(), microphone=(), geolocation=()');r.headers.set('X-Frame-Options','DENY');r.headers.set('Strict-Transport-Security','max-age=31536000');return r;}
function escape(s){return String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
function errorPage(status,message){return new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/css/style.css"><title>Pinoy Legends — ${status}</title><main class="container page"><section class="card"><p class="eyebrow">${status}</p><h1>Something needs your attention</h1><p>${escape(message)}</p><a class="button" href="/">Go to homepage</a> <a class="button secondary" href="/auth/login">Log in with Discord</a></section></main></html>`,{status,headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'}});}
async function maintenancePage(request,env,m){
 const asset=await env.ASSETS.fetch(new Request(new URL('/maintenance.html',request.url)));
 if(!asset.ok)fail(503,'The website is under maintenance. Please check back soon.');
 const end=m.maint_end||'';
 const mail=/^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/.test(m.official_email||'')?m.official_email:'';
 const parts={MESSAGE:escape(m.maint_message||'We are doing some quick maintenance. Please check back soon.'),END:escape(end),START:escape(m.maint_start||''),CONTACT:mail?`Questions? <a href="mailto:${escape(mail)}">${escape(mail)}</a>`:'',DISCORD_LINK:/^https:\/\//.test(m.discord_url||'')?`<a class="button" href="${escape(m.discord_url)}" rel="noopener">Join our Discord</a>`:''};
 const html=(await asset.text()).replace(/\{\{(MESSAGE|END|START|CONTACT|DISCORD_LINK)\}\}/g,(_,k)=>parts[k]);
 let retry=600;if(end){const s=Math.ceil((Date.parse(end)-Date.now())/1000);if(s>0)retry=Math.min(s,86400);}
 return new Response(request.method==='HEAD'?null:html,{status:503,headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Retry-After':String(retry)}});
}
async function route(request,env,ctx){const url=new URL(request.url),path=url.pathname;
 if(!env.DB||!env.IMAGES)fail(503,'Website setup is incomplete. The owner must bind the D1 database as DB and the R2 bucket as IMAGES in the Cloudflare Dashboard.');
 const maint=await loadMaintenance(env).catch(()=>({})),phase=phaseOf(maint);
 if(phase==='active'){
  if(path==='/profile'){const u=await identity(request,env).catch(()=>null);if(u?.admin)return new Response(null,{status:302,headers:{Location:'/admin','Cache-Control':'no-store'}});}
  const open=path.startsWith('/auth/')||path==='/login'||path==='/login.html'||path==='/admin'||path.startsWith('/admin/')||(path.startsWith('/api/')&&path!=='/api/feedback'&&path!=='/api/turnstile'&&!path.startsWith('/api/livechat/'))||/^\/(css|js|assets)\//.test(path)||path.startsWith('/media/')||path==='/avatar'||/^\/legal\/(terms|privacy)(\.html)?$/.test(path);
  if(!open){if(!['GET','HEAD'].includes(request.method))fail(503,'The website is under maintenance. Please try again later.');return maintenancePage(request,env,maint);}
 }
 if(path.startsWith('/auth/facebook/'))return facebookRoute(request,env,path);
 if(path.startsWith('/auth/google/'))return googleRoute(request,env,path);
 if(path.startsWith('/auth/'))return authRoute(request,env,path);
 if(path==='/api/admin/uploads'&&request.method!=='GET')return uploadRoute(request,env,path);
 if(path==='/api/admin/livechat'||path.startsWith('/api/admin/livechat/')||path.startsWith('/api/livechat/'))return livechatRoute(request,env,path);
 if(path.startsWith('/api/account/'))return accountRoute(request,env,path);
 if(path.startsWith('/api/'))return api(request,env,path,ctx);
 if(!['GET','HEAD'].includes(request.method))fail(405,'This page supports reading only.');
 if(path.startsWith('/team-avatar/'))return teamAvatar(env,path.slice(13),request);
 if(path==='/avatar') {const user=await identity(request,env);const target=user?avatar(user):null;if(!target)fail(404,'Avatar not available.');const result=await fetch(target);if(!result.ok)fail(502,'Discord avatar is temporarily unavailable.');return new Response(request.method==='HEAD'?null:result.body,{headers:{'Content-Type':'image/webp','Cache-Control':'private, no-store'}});}
 if(path.startsWith('/media/')) {const key=path.slice(7);if(!/^img\/[a-f0-9-]{36}\.webp$/.test(key))fail(404,'Image not found.');const object=await env.IMAGES.get(key);if(!object)fail(404,'Image not found.');return new Response(request.method==='HEAD'?null:object.body,{headers:{'Content-Type':'image/webp','Cache-Control':'public, max-age=31536000, immutable',ETag:object.httpEtag}});}
 if(path==='/admin'||path.startsWith('/admin/')){const user=await identity(request,env);if(!user)fail(401,'Log in with Discord to open the admin panel. If login is not configured, the owner must complete the Dashboard setup first.');if(!user.admin)fail(403,'The admin panel is available only to the Owner and authorized, non-suspended admins.');}
 let asset=pages[path];if(!asset&&/^\/team\/PL\d{12}\/?$/.test(path))asset='team.html';if(!asset&&/^\/(css|js|assets|seasonal)\/[a-zA-Z0-9_./-]+$/.test(path)&&!path.includes('..'))asset=path.slice(1);if(!asset)fail(404,'This page does not exist.');
 const object=await env.ASSETS.fetch(new Request(new URL('/'+asset,request.url)));if(!object.ok)fail(503,'A website file is missing from the site folder in the repository.');const type=mime[asset.split('.').pop()];if(!type)fail(404,'File not found.');const etag=object.headers.get('ETag');const headers={'Content-Type':type,'Cache-Control':asset.endsWith('.html')||asset.endsWith('.js')||asset.endsWith('.css')?'no-cache':'public, max-age=86400'};if(etag)headers.ETag=etag;if(asset.startsWith('assets/avatars/'))headers['Cache-Control']='public, max-age=604800';if(asset==='admin/index.html'||asset==='profile.html'||asset==='settings.html')headers['Cache-Control']='no-store';if(phase==='notice'&&asset.endsWith('.html')&&asset!=='admin/index.html'){const fmt=d=>new Intl.DateTimeFormat('en-PH',{timeZone:'Asia/Manila',dateStyle:'medium',timeStyle:'short'}).format(new Date(d));const until=maint.maint_end?` and should finish around ${fmt(maint.maint_end)} PHT`:'';const bar=`<div class="maint-banner" role="status">🛠️ Scheduled maintenance starts ${escape(fmt(maint.maint_start))} PHT${escape(until)}. The website will be unavailable during that time.</div>`;let html=await object.text();html=/<header/i.test(html)?html.replace(/<header/i,bar+'<header'):html.replace(/<body[^>]*>/i,x=>x+bar);delete headers.ETag;headers['Cache-Control']='no-store';return new Response(request.method==='HEAD'?null:html,{headers});}
 if(etag&&request.headers.get('If-None-Match')===etag)return new Response(null,{status:304,headers});return new Response(request.method==='HEAD'?null:object.body,{headers});
}
export default {async fetch(request,env,ctx){try{return secure(await route(request,env,ctx));}catch(e){const status=e.status||500;const message=e.status?e.message:'The website could not finish this request. Please try again. If this continues, ask the owner to check the D1 schema and Worker bindings.';return secure(new URL(request.url).pathname.startsWith('/api/')?json({error:message},status):errorPage(status,message));}}};
