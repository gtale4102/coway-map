/**
 * 서버 무작위 시험 - 기기 3대가 무작위로 고치고 끊기는 상황을 실제 서버 코드(apps-script\Code.js)로 반복합니다.
 *
 *   node "시험/서버 무작위 시험.js" 2000 1       횟수 · 첫 종자
 * 환경 변수 V=1 이면 어긋난 사례를 보이고, SERVER_CODE 로 다른 서버 코드 파일을 지정할 수 있습니다.
 *
 * 기기의 동작과 판정은 설계 모형(시험모형_4판\sim.js)을 그대로 옮긴 것이고, 바꾼 줄에는 「// 바꿈」을 적었습니다.
 * 서버는 실제 코드를, 대조는 저장규칙.js 를 씁니다. 화면은 모형이 대신하므로 화면을 확인한 결과가 아닙니다.
 */
'use strict';
const fs = require('fs'), path = require('path');
const SR = require('../저장규칙.js');
const { Server: MockServer } = require('./모의 구글 시트.js');
const { ruleVersion } = require('../도구/저장규칙 반영.js');
const CODE = fs.readFileSync(process.env.SERVER_CODE || path.join(__dirname, '../apps-script/Code.js'), 'utf8').replace(/\r/g, '');
const VERSION = ruleVersion(fs.readFileSync(path.join(__dirname, '../저장규칙.js'), 'utf8'));

// ── 모형과 실제 코드를 잇는 부분 ──
const C = x => x === undefined ? undefined : JSON.parse(JSON.stringify(x));
const so = o => Object.keys(o).sort().reduce((r, k) => (o[k] === undefined || o[k] === null || (r[k] = o[k]), r), {});
const M = {};
// 모형의 좌표 글자 「G:주소」 ↔ 위도 · 경도. 글자마다 다른 숫자를 줍니다.
const points = new Map(), labels = new Map();
function point(label) {
  if (!points.has(label)) { const n = points.size + 1, p = { lat: 33 + n / 1e6, lng: 126 + n / 1e6 }; points.set(label, p); labels.set(p.lat + '/' + p.lng, label); }
  return points.get(label);
}
function pointLabel(row) {
  if (typeof row.lat === 'number') { const l = labels.get(row.lat + '/' + row.lng); if (!l) throw new Error('짝이 맞지 않는 좌표'); row.lat = l; }
  delete row.lng;
}
function flat(st) {
  const x = C(st);
  for (const c of x.customers.concat(x.trash)) for (const a of c.addresses) if (a.lat) Object.assign(a, point(a.lat));
  return SR.flatten({ customers: x.customers, trash: x.trash, categories: x.cats });
}
function nest(t) {
  const d = SR.assemble(t);
  for (const c of d.customers.concat(d.trash)) { delete c.lat; delete c.lng; c.addresses.forEach(pointLabel); }
  return { customers: d.customers, trash: d.trash, cats: d.categories };
}
function diff(base, cur, intent) {
  const w = {};
  for (const id of Object.keys(intent)) w[id] = intent[id].into ? { into: intent[id].into } : { del: true, purge: true };
  return SR.diff(base, cur, w);
}
const groups = ops => new Map(SR.buildGroups(ops).map((g, i) => [i, g.ops]));
const applyGroup = (w, ops, force, h) => SR.applyGroup(w, ops, { force, events: h });

class Server {
  constructor(t) {
    this.h = [];
    this.mock = new MockServer(CODE);
    this.mock.call('createStorageTabs_');
    for (const z of SR.TABLES) {
      const def = SR.TABS[z], sheet = this.mock.book.sheet(def.title), titles = sheet.rows[0];
      sheet.rows = [titles].concat(Object.keys(t[z]).map(id => { const c = SR.toCells(z, id, t[z][id]); return titles.map(x => c[x]); }));
    }
    this.mock.call('setStorageMode_', '새 방식');
  }
  // 시트에 저장된 행 그대로입니다. 조회 응답은 소속을 잃은 행을 보여 주지 않으므로 판정에는 시트를 씁니다.
  raw() {
    const t = SR.emptyTables();
    for (const z of SR.TABLES) {
      const def = SR.TABS[z], v = this.mock.book.values(def.title);
      for (const r of v.slice(1)) {
        const cells = Object.fromEntries(v[0].map((x, i) => [x, r[i] === undefined ? '' : r[i]]));
        if (cells[def.idTitle] !== '') t[z][cells[def.idTitle]] = SR.fromCells(z, cells);
      }
    }
    return t;
  }
  get t() {
    const t = this.raw();
    for (const id of Object.keys(t.log)) if (t.log[id].gone) delete t.log[id];
    for (const id of Object.keys(t.addr)) pointLabel(t.addr[id]);
    return t;
  }
  // 기기가 받는 자료는 실제 조회 응답입니다.
  load() {
    const r = this.mock.post({ action: 'load' });
    if (!r.ok) throw new Error('조회 실패 ' + JSON.stringify(r));
    return SR.flatten(r.data);
  }
  request(rid, ops) {
    const before = this.raw(), email = rid[0] === 'A' ? 'user1@example.com' : 'user2@example.com';
    const r = this.mock.post({ action: 'apply', requestId: rid, ruleVersion: VERSION, changes: ops }, email);
    if (!r.ok && r.outcome !== 'conflict') throw new Error('예상하지 않은 응답 ' + JSON.stringify(r) + ' ' + this.mock.errors.slice(-1));
    this.record(before, this.raw(), r.ok);
    return { ok: r.ok, again: r.again, data: this.load() };
  }
  // 저장 전후의 시트를 비교해 모형 서버의 기록(h)과 같은 뜻의 기록을 만듭니다.
  record(before, after, ok) {
    const h = [], skip = new Set(['updatedAt', 'updatedBy', 'by', 'at', 'order', 'gone', 'into', 'deletedAt', 'lng']), cleared = new Set();
    for (const id of Object.keys(before.cust)) {
      if (!after.cust[id]) throw new Error('고객사 행이 없어짐');
      if (after.cust[id].status !== SR.PURGED || before.cust[id].status === SR.PURGED) continue;
      const kids = ['addr', 'log'].flatMap(z => Object.keys(before[z]).filter(i => before[z][i].cid === id && !before[z][i].gone));
      kids.forEach(i => cleared.add(i)); h.push({ t: 'cust', id, purge: kids });
    }
    for (const z of ['cust', 'addr', 'log', 'cat']) for (const id of Object.keys(after[z])) {
      const b = before[z][id], a = after[z][id];
      if (!b) { h.push({ t: z, id, add: a }); continue; }
      if (a.gone) { if (!b.gone && !cleared.has(id)) h.push({ t: z, id, del: b }); continue; }
      if (z === 'cust' && a.status === SR.PURGED) continue;
      for (const f of new Set(Object.keys(b).concat(Object.keys(a)))) {
        if (skip.has(f) || SR.eq(b[f], a[f]) || (f === 'status' && a.status === SR.MERGED)) continue;
        h.push({ t: z, id, f, prev: b[f] ?? null, to: a[f] ?? null });
      }
      if (z === 'cust' && a.status === SR.MERGED && b.status !== SR.MERGED) h.push({ t: z, id, merge: a.into, prev: b });
    }
    if (!ok && h.length) throw new Error('충돌한 요청이 시트를 바꿈');
    this.h.push(...h);
  }
}

// ── 설계 모형 sim.js ──
const rng=s=>()=>(s=(s*48271)%2147483647)/2147483647;let uid=0;const vals=o=>o.set?Object.values(o.set).map(x=>x[1]):o.row?Object.values(o.row):[];
// 기기: base = 마지막으로 서버에서 받은 자료 · q = 저장 대기 목록(저장을 누른 순간의 변경을 화면과 따로 적어 둔 것) · fly = 결과를 모르는 요청
class Dev{constructor(n,srv,R,S){Object.assign(this,{n,s:srv,R,S,q:[],fly:null,intent:{}});this.base=srv.load();this.show(C(this.base))} // 바꿈
 show(t){this.st=nest(t);this.cap=flat(this.st);this.intent={}}
 cur(){return flat(this.st)}
 busy(){return this.fly||this.q.length||diff(this.cap,this.cur(),this.intent).ops.length}
 // 저장을 누름: 직전 화면과 비교한 변경을 저장 대기 목록에 적는다. 까닭 없이 없어진 것이 있으면(자료 손상) 목록에 적지 않고 화면을 다시 만든다.
 capture(){const cur=this.cur(),{ops,odd}=diff(this.cap,cur,this.intent);for(const[,os]of groups(ops))os.forEach(o=>{if(o.set&&o.set.cid&&!cur.cust[o.set.cid[0]]&&this.cap.cust[o.set.cid[0]]&&!os.some(p=>p.k==='merge'&&p.id===o.set.cid[0]))this.S.half.push(o)});
  if(ops.length)this.q.push(C(ops));this.cap=cur;this.intent={};if(odd){this.S.odd+=odd;this.reopen()}}
 lists(){return[...(this.fly?[this.fly.ops]:[]),...this.q]}
 // 앱을 닫았다 다시 열기(자료 손상을 알아챘을 때도 같음): 받은 자료 + 저장 대기 목록만으로 화면을 다시 만든다
 reopen(){const o=JSON.parse(JSON.stringify({b:this.base,q:this.q,f:this.fly}));this.base=o.b;this.q=o.q;this.fly=o.f;const w=C(this.base);for(const l of this.lists())for(const[,os]of groups(l)){const b=applyGroup(w,os,true,[]);if(b.length)this.S.reopenBad++}this.show(w)}
 tell(os){this.S.toldN+=os.length;os.forEach(o=>{vals(o).forEach(v=>this.S.told.add(v));this.S.told.add(o.k+o.t+o.id)})}
 // 새로 받은 자료 위에 저장 대기 변경을 차례로 다시 얹는다. 어긋난 묶음은 사용자에게 묻고(여기서는 무작위), 저장할 수 없는 것은 알린다.
 rebuild(data,lists){const w=C(data),q=[];for(const ops of lists){const it={},before=flat(nest(w));for(const[,os]of groups(ops)){let t=C(w),h=[];let bad=applyGroup(t,os,false,h);
   if(bad.length&&!M.noClientCheck){this.S.asked++;if(bad.every(b=>b.can)&&this.R()<.5){t=C(w);h=[];bad=applyGroup(t,os,true,h);if(!bad.length){os.forEach(o=>vals(o).forEach(v=>this.S.forced.add(v)));h.forEach(x=>{if(x.f==='status'&&x.to==='사용')this.S.restored.add(x.id)})}}if(bad.length){this.tell(os);continue}}
   else if(bad.length){t=C(w);bad=applyGroup(t,os,true,[]);if(bad.length){this.tell(os);continue}}
   Object.assign(w,t);os.forEach(o=>{if(o.k==='merge')it[o.id]={into:o.into};if(o.k==='purge'||o.k==='del')it[o.id]={x:1}})}
   const n=diff(before,flat(nest(w)),it).ops;if(n.length)q.push(n)} // 목록을 합치지 않고 저장을 누른 순서대로 유지, 수정 전 값만 새로 맞춘다
  this.base=C(data);this.show(w);this.q=q}
 refresh(){this.capture();if(!this.fly)this.rebuild(this.s.load(),this.q)} // 바꿈
 async sync(net){const S=this.S;this.capture();for(let i=0;i<40;i++){if(!this.fly){if(!this.q.length)return true;this.fly={rid:this.n+(++uid),ops:this.q.shift()}}
   const f=this.fly;if(net&&this.R()<.2){S.lostReq++;return false}const r=this.s.request(f.rid,f.ops);if(net&&this.R()<.2){S.lostRes++;if(M.noConfirm){this.q.unshift(f.ops);this.fly=null}return false}
   this.fly=null;if(!r.ok)S.conf++;this.rebuild(r.data,r.ok?this.q:[f.ops,...this.q])}
  S.stuck++;return false}}
function act(d,R,S){const st=d.st,cs=st.customers,pick=a=>a[Math.floor(R()*a.length)],x=R(),c=cs.length?pick(cs):null;
 const ed=(z,o,f,cid)=>{const v='v'+(++uid);S.ed.push({v,key:z+o.id,f,d:d.n,cid,saw:o[f]||null});o[f]=v}; // 바꿈
 if(x<.04&&st.cats.length){ed('cat',pick(st.cats),'name');return}if(x<.05){st.cats.push({id:'K'+(++uid),name:'분류'+uid});return}if(x<.055&&st.cats.length>1){const k=st.cats.pop();S.own.set(d.n+k.id,S.ed.length);d.intent[k.id]={x:1};return}
 if(x<.09){d.capture();d.reopen();return}if(x<.13){d.refresh();return}
 if(x<.145){d.capture();S.corrupt++;if(R()<.5)cs.forEach(k=>k.addresses=[]);else st.customers=[];return} // 기기 자료 손상
 if(!c)return;
 if(x<.32){const f=pick(['memo','name','category']);ed('cust',c,f,c.id);if(f==='category')st.cats.push({id:c[f],name:'분류'+c[f]})} // 바꿈
 else if(x<.48&&c.addresses.length){const a=pick(c.addresses);ed('addr',a,pick(['contactPhone','contactName','address']),c.id);a.lat='G:'+a.address}
 else if(x<.68){const id='L'+(++uid);c.logs.push({id,type:'call',memo:'m'+uid,...(c.addresses[0]&&R()<.5?{addressId:c.addresses[0].id}:{})});S.logs.add(id)}
 else if(x<.74)c.addresses.push({id:'A'+(++uid),address:'x'+uid});
 else if(x<.77&&c.addresses.length>1){const a=c.addresses.pop();d.intent[a.id]={x:1};S.delA.add(a.id);S.own.set(d.n+a.id,S.ed.length)}
 else if(x<.82){const id='C'+(++uid);cs.push({id,name:'n'+uid,category:'c',memo:'',owner:'태일',addresses:[{id:'A'+(++uid),address:'y'}],logs:[]})}
 else if(x<.87){st.customers=cs.filter(z=>z!==c);st.trash.unshift({...c,deletedAt:'t'+(++uid)})}
 else if(x<.90&&st.trash.length){const t=st.trash.shift();delete t.deletedAt;st.customers.push(t);S.restored.add(t.id)}
 else if(x<.92&&st.trash.length){if(d.busy())return;const t=st.trash.pop();d.intent[t.id]={x:1};t.logs.forEach(l=>S.localPurge.add(l.id));S.own.set(d.n+t.id,S.ed.length);t.addresses.forEach(a=>S.own.set(d.n+a.id,S.ed.length))}
 else if(x<.965&&cs.length>3){const b=pick(cs);if(b!==c){c.addresses=c.addresses.concat(b.addresses);c.logs=c.logs.concat(b.logs);st.customers=cs.filter(z=>z!==b);d.intent[b.id]={into:c.id};S.localMerge.add(b.id);S.ownM.set(d.n+b.id,S.ed.length)}}
 else if(c.addresses.length>1){const a=c.addresses[c.addresses.length-1],own=c.logs.filter(l=>l.addressId===a.id);c.addresses=c.addresses.filter(z=>z!==a);c.logs=c.logs.filter(l=>l.addressId!==a.id);cs.push({id:'C'+(++uid),name:c.name,category:c.category,memo:'',owner:c.owner,addresses:[a],logs:own})}}
const canon=t=>{const n=nest(t);const k=a=>a.map(so).sort((x,y)=>x.id<y.id?-1:1);return JSON.stringify([n.customers,n.trash].map(q=>q.map(c=>so({...c,addresses:k(c.addresses),logs:k(c.logs)})).sort((x,y)=>x.id<y.id?-1:1)).concat([k(n.cats)]))};
(async()=>{const N=+process.argv[2]||1000,A=+process.argv[3]||1;const t={회차:0,이력:0,수정:0,유실이력:0,유실수정:0,묻지않고덮음:0,부활:0,고아:0,기기불일치:0,반쪽병합:0,의도없는주소삭제:0,미전송:0,사용자확인:0,버리고알림:0,충돌응답:0,요청끊김:0,응답끊김:0,손상주입:0,손상감지:0,막힘:0,다시열기오류:0,좌표어긋남:0};
const say=(k,s,...m)=>{t[k]++;if(t[k]<=2&&process.env.V)console.log(k,'seed',s,...m)};
for(let s=A;s<A+N;s++){uid=0;const R=rng(s*7919+3);const init={customers:[...Array(6)].map((_,i)=>({id:'c'+i,name:'n'+i,category:'c',memo:'',owner:'태일',addresses:[{id:'a'+i,address:'x'},{id:'b'+i,address:'z'}],logs:[{id:'l'+i,type:'call',memo:''}]})),trash:[],cats:[{id:'c',name:'다'},{id:'k1',name:'가'},{id:'k2',name:'나'}]}; // 바꿈
 const srv=new Server(flat(init)),S={conf:0,lostReq:0,lostRes:0,stuck:0,odd:0,asked:0,corrupt:0,ed:[],half:[],own:new Map,ownM:new Map,toldN:0,reopenBad:0,forced:new Set,told:new Set,logs:new Set,delA:new Set,restored:new Set,localPurge:new Set,localMerge:new Set};
 const D=['A','B','C'].map(n=>new Dev(n,srv,R,S));
 for(let i=0;i<60;i++){const d=D[Math.floor(R()*3)];act(d,R,S);d.capture();if(R()<.7)await d.sync(true)}
 for(let k=0;k<5;k++)for(const d of D)await d.sync(false);for(const d of D){if(d.busy())t.미전송++;d.refresh();if(canon(flat(d.st))!==canon(srv.t))say('기기불일치',s)}
 const T=srv.t,purged=new Set(srv.h.filter(h=>h.purge).flatMap(h=>h.purge));
 for(const l of S.logs)if(!T.log[l]&&!purged.has(l)&&!S.told.has('addlog'+l)&&!S.localPurge.has(l))say('유실이력',s,l);
 const W=new Map();srv.h.forEach(h=>{if(h.f)W.set(h.to,h);if(h.add)Object.values(h.add).forEach(v=>W.set(v,h))});
 S.ed.forEach((e,i)=>{if(W.has(e.v)||S.told.has(e.v))return; // 서버에 도착했거나, 그 값을 화면에 알렸으면 정상
   if(S.ed.slice(i+1).some(x=>x.key===e.key&&x.f===e.f&&x.d===e.d))return; // 같은 기기가 같은 항목을 다시 고침
   const id=e.key.replace(/^(cust|addr|cat)/,'');const late=(m,k)=>m.has(k)&&m.get(k)>i;if(late(S.own,e.d+id)||(e.cid&&late(S.own,e.d+e.cid))||(e.key.startsWith('cust')&&late(S.ownM,e.d+id)))return; // 같은 기기가 그 뒤에 직접 삭제·병합함
   say('유실수정',s,JSON.stringify(e))});
 // 묻지 않고 덮음: 서버의 직전 값이 그 기기가 화면에서 본 적 없는 값
 srv.h.forEach(h=>{if(!h.f||h.force||typeof h.to!=='string'||h.to[0]!=='v')return;const i=S.ed.findIndex(x=>x.v===h.to);if(i<0)return;const e=S.ed[i];const seen=new Set();for(let j=i;j>=0;j--){const x=S.ed[j];if(x.key===e.key&&x.f===e.f&&x.d===e.d){seen.add(JSON.stringify(x.saw));if(S.forced.has(x.v)||S.forced.has(x.saw))seen.add(JSON.stringify(h.prev??null))}}
   if(!seen.has(JSON.stringify(h.prev??null))&&!S.forced.has(e.v))say('묻지않고덮음',s,JSON.stringify(e),h.prev)});
 for(const id in T.cust)if(T.cust[id].status==='사용'){const q=srv.h.filter(h=>h.t==='cust'&&h.id===id);let last='사용';q.forEach(h=>{if(h.merge)last='병합';if(h.purge)last='영구';if(h.f==='status'){if(h.to==='사용'&&!(h.force||S.restored.has(id)))say('부활',s,id);last=h.to}});if(last!=='사용')say('부활',s,id,last)}
 for(const z of['addr','log'])for(const i in T[z]){if(T[z][i].gone)continue;const c=T.cust[T[z][i].cid];if(!c||(c.status!=='사용'&&c.status!=='휴지통'))say('고아',s,z,i)}
 srv.h.forEach(h=>{if(h.del&&h.t==='addr'&&!S.delA.has(h.id))say('의도없는주소삭제',s,h.id)});
 for(const i in T.addr){const q=T.addr[i];if(!q.gone&&q.lat&&q.lat!=='G:'+q.address)say('좌표어긋남',s,i)}
 if(S.half.length)say('반쪽병합',s,JSON.stringify(S.half[0]));t.회차++;t.이력+=S.logs.size;t.수정+=S.ed.length;t.사용자확인+=S.asked;t.버리고알림+=S.toldN;t.다시열기오류+=S.reopenBad;t.충돌응답+=S.conf;t.요청끊김+=S.lostReq;t.응답끊김+=S.lostRes;t.손상주입+=S.corrupt;t.손상감지+=S.odd;t.막힘+=S.stuck}
console.log(JSON.stringify(t));if(['유실이력','유실수정','묻지않고덮음','부활','고아','기기불일치','반쪽병합','의도없는주소삭제','미전송','막힘','다시열기오류','좌표어긋남'].some(k=>t[k]))process.exitCode=1})(); // 바꿈
