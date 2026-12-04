const $=id=>document.getElementById(id);
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const readJSON=(storage,k,fallback)=>{try{return JSON.parse(storage.getItem(k))??fallback;}catch{return fallback;}};
let state=readJSON(localStorage,CACHE_KEY,emptyState());
if(!state||!Array.isArray(state.homes)||!state.pending)state=emptyState();
let page='rank',listMode='rank',selected='',pageNumber=1,comparison=new Set(),busy=false,syncRequested=false,conflicts=[],syncMessage='まだ同期していません',syncError=false,editBase=null,installPrompt=null;
const filters={q:'',budget:'4500',walk:'20',rooms:'',livingFloor:'1',unknown:true,sort:'score'};
const PAGE_SIZE=10;
const labels={busStation:'バス利用駅',busStop:'バス停名',busMinutes:'バス乗車（分）',busStopWalk:'バス停から徒歩（分）',busAccessVerified:'バス経路の確認',busAccessNote:'バス経路の根拠・確認日',name:'物件名',address:'所在地',station:'最寄駅',price:'物件価格',walk:'駅徒歩',rooms:'間取り',livingFloor:'LDKの階',livingFloorNote:'LDK階の根拠・間取り図メモ',building:'建物',landArea:'土地面積',buildingArea:'建物面積',fees:'諸費用',landTenure:'土地の権利',listingStatus:'販売状況',memo:'調査・評価メモ',userMemo:'自分のメモ',url:'物件URL',hazard:'ハザード',hazardNote:'ハザード調査の詳細',hazardUrl:'ハザード資料URL',hazardCheckedAt:'ハザード確認日',slope:'坂道',slopeNote:'駅からのルート・坂道',child:'子育て',childNote:'学校・保育園',shops:'買い物',shopsNote:'買い物・医療',asset:'資産価値',assetNote:'資産価値の根拠',researchUrl:'生活環境の資料URL',researchCheckedAt:'生活環境の確認日'};
const ratings={safe:'確認範囲で指定・想定なし',minor:'低い浸水想定等の懸念',medium:'明確な懸念あり',high:'重大な懸念あり',flat:'ほぼ平坦',gentle:'緩やかな坂',steep:'急坂・長い坂',stairs:'階段・非常に急な坂',good:'良い',ok:'普通',bad:'懸念あり'};
const visitTasks=['敷地・号棟と販売図面を照合','洪水・内水の想定を確認','土砂災害の区域を確認','駅から歩き、坂道・夜道を確認','小学校・保育園・通学路を確認','スーパー・病院を確認','騒音・日当たり・道路を確認','所有権・販売状況・諸費用を確認','1階LDKか間取り図で確認'];
function persist(next){try{localStorage.setItem(CACHE_KEY,JSON.stringify(next));state=next;}catch{throw Error('端末への保存に失敗しました。空き容量・ブラウザの保存設定を確認し、保存をやり直してください。');}}
function notify(msg){$('toast').textContent=msg;$('toast').classList.remove('hidden');clearTimeout(notify.timer);notify.timer=setTimeout(()=>$('toast').classList.add('hidden'),5000);}
function setStatus(msg,error=false){syncMessage=msg;syncError=error;renderStatus();}
function renderStatus(){const n=Object.keys(state.pending).length;$('syncBar').classList.toggle('error',syncError||n>0);$('syncText').textContent=busy?'同期中…':syncMessage;$('pendingText').textContent=n?`端末に保存済み・未送信 ${n}件`:state.lastSync?`最終同期 ${dateText(state.lastSync)}`:'起動時・画面に戻ったときに自動更新';$('syncButton').disabled=busy;$('syncButton').textContent=n?'保存を再送':'今すぐ更新';}
function dateText(v){if(!v)return '未確認';const d=new Date(v);return Number.isNaN(d.getTime())?String(v):d.toLocaleString('ja-JP',{timeZone:'Asia/Tokyo',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});}
function money(v){return number(v)==null?'未確認':Number(v).toLocaleString('ja-JP')+'万円';}
function value(v,suffix=''){return v==null||v===''?'未確認':String(v)+suffix;}
function badge(text,kind=''){return `<span class="badge ${kind}">${esc(text)}</span>`;}
function button(action,text,id='',kind='secondary'){return `<button type="button" class="${kind}" data-action="${action}" data-id="${esc(id)}">${esc(text)}</button>`;}
function link(url,text,kind='secondary'){const u=validUrl(url);return u?`<a class="button ${kind}" href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(text)} ↗</a>`:'';}
function mapLink(h,term){return 'https://www.google.com/maps/search/?api=1&query='+encodeURIComponent([h.address||h.station,term].filter(Boolean).join(' '));}
function findHome(id){return state.homes.find(h=>h.id===id);}
function go(next,id=''){page=next;selected=id;if(['rank','new','favorites','history'].includes(next)){listMode=next;pageNumber=1;}render();window.scrollTo({top:0,behavior:'instant'});}
function queuePatch(id,changes){persist(enqueue(state,id,changes));renderStatus();return true;}
function migrate(remote){
 let next=receive(state,remote);
 if(!next.migrationComplete){
  const notes=readJSON(localStorage,'my-home-personal-notes-v1',{}),old=readJSON(sessionStorage,'my-home-ranking-private-session-v2',[]),favorites=new Set(readJSON(localStorage,'my-home-favorites-v1',[]));
  for(const h of old)if(h?.id&&h?.name&&!next.homes.some(x=>x.id===h.id))next=enqueue(next,h.id,h);
  for(const h of [...next.homes]){const n=notes[h.id];if(n&&typeof n==='object')next=enqueue(next,h.id,n);if(favorites.has(h.id))next=enqueue(next,h.id,{favorite:true});}
  next.migrationComplete=true;
 }
 return next;
}
async function sync(){
 const token=localStorage.getItem(TOKEN_KEY);if(!token)return;if(busy){syncRequested=true;return;}
 busy=true;renderStatus();
 try{
  const store=new GitHubStore(token);
  if(!state.migrationComplete){const remote=await store.read();persist(migrate(remote.data));}
  let sentCount=0;
  for(let i=0;i<3&&Object.keys(state.pending).length;i++){
   const sent=clone(state.pending),remote=await store.write(sent);sentCount+=Object.keys(sent).length;persist(acknowledge(state,sent,remote));
  }
  const remote=await store.read();const before=new Set(state.homes.map(h=>h.id));persist(receive(state,remote.data));conflicts=[];
  const added=state.homes.filter(h=>!before.has(h.id)).length;
  let verification='';
  if(state.connectionVerifiedVersion!==VERSION&&!Object.keys(state.pending).length){
   try{const verified=await store.verifyWrite();persist({...receive(state,verified),connectionVerifiedVersion:VERSION,connectionVerifiedAt:now(),connectionVerificationError:''});verification='・この端末の保存と再読込も確認済み';}
   catch(e){persist({...state,connectionVerificationError:e.message});verification='・読込成功／書込確認は未完了（設定を確認）';}
  }
  setStatus(`${sentCount?sentCount+'件をGitHubに保存。':''}登録 ${state.homes.length}件${added?'・新規 '+added+'件':''}を同期しました${verification}`,!!state.connectionVerificationError);
 }catch(e){
  if(e instanceof ConflictError){conflicts=e.conflicts;setStatus('編集の競合があります。「設定」で保存する内容を選んでください。',true);}
  else setStatus((Object.keys(state.pending).length?'端末保存済み／GitHub保存待ち：':'同期できませんでした：')+(e.name==='TimeoutError'?'通信がタイムアウトしました。':e.message),true);
 }finally{busy=false;renderStatus();if(page!=='edit')render();if(syncRequested){syncRequested=false;queueMicrotask(sync);}}
}
async function login(e){e.preventDefault();const input=e.target.querySelector('input[type=password]'),token=input.value.trim(),error=e.target.querySelector('[role=alert]'),submit=e.target.querySelector('button[type=submit]');if(!token)return;submit.disabled=true;error.textContent='接続を確認しています…';
 try{const remote=await new GitHubStore(token).read();localStorage.setItem(TOKEN_KEY,token);persist({...migrate(remote.data),connectionVerifiedVersion:'',connectionVerifiedAt:'',connectionVerificationError:''});input.value='';showPrivate();page='rank';render();await sync();}
 catch(e){error.textContent=e.message;}finally{submit.disabled=false;}
}
function showPrivate(){$('loginGate').classList.add('hidden');$('privateApp').classList.remove('hidden');}
function logout(){localStorage.removeItem(TOKEN_KEY);$('privateApp').classList.add('hidden');$('loginGate').classList.remove('hidden');$('loginError').textContent='ログアウトしました。未送信の編集はこの端末に残っています。';}
function render(){
 renderStatus();document.querySelectorAll('[data-nav]').forEach(b=>b.setAttribute('aria-current',b.dataset.nav===(page==='detail'||page==='edit'?listMode:page)?'page':'false'));
 const el=$('content');if(['rank','new','favorites','history'].includes(page)&&$('listResults')&&document.activeElement===$('search')){refreshListResults();return;}if(page==='detail')el.innerHTML=renderDetail(findHome(selected));else if(page==='edit')el.innerHTML=renderForm(findHome(selected));else if(page==='compare')el.innerHTML=renderCompare();else if(page==='settings')el.innerHTML=renderSettings();else el.innerHTML=renderList();
 if(page==='edit')bindForm();
}
function listMatches(){
 const view=listMode==='new'?'rank':listMode,sort=listMode==='new'?'new':filters.sort;
 const arr=filterHomes(state.homes,{...filters,view,sort});const pages=Math.max(1,Math.ceil(arr.length/PAGE_SIZE));pageNumber=Math.min(pageNumber,pages);
 return {arr,pages};
}
function renderListResults(arr,pages){
 return `<div class="cards">${arr.slice((pageNumber-1)*PAGE_SIZE,pageNumber*PAGE_SIZE).map(h=>card(h)).join('')}</div>${!arr.length?'<div class="empty">該当する物件はありません。<br>絞り込みを解除するか、物件を登録してください。</div>':''}
 <div class="actions pagination">${pageNumber>1?button('prev','前へ'):''}<span class="muted">${pageNumber} / ${pages}ページ</span>${pageNumber<pages?button('next','次へ'):''}</div>`;
}
function refreshListResults(){
 const results=$('listResults');if(!results)return;
 const {arr,pages}=listMatches();results.innerHTML=renderListResults(arr,pages);
 const count=$('resultCount');if(count)count.textContent=`表示 ${arr.length}件 / 全登録 ${state.homes.length}件。販売・1階LDK確認済みのみ候補に表示。確認待ち・条件外は履歴に保存。`;
}
function renderList(){
 const {arr,pages}=listMatches(),sort=listMode==='new'?'new':filters.sort;
 const candidates=state.homes.filter(h=>!inHistory(h)).length;
 const title={rank:'物件ランキング',new:'新しく登録した物件',favorites:'お気に入り',history:'確認待ち・成約・履歴'}[listMode]||'物件一覧';
 return `<div class="stats"><div class="stat"><b>${state.homes.length}</b><span>全登録物件</span></div><div class="stat"><b>${candidates}</b><span>検討候補</span></div><div class="stat"><b>${state.homes.filter(h=>h.favorite&&!inHistory(h)).length}</b><span>お気に入り</span></div></div>
 <div class="row viewtitle"><h2>${title}</h2>${button('add','＋ 物件登録','','')}</div>
 <div class="panel"><label class="tiny" for="search">駅・住所・物件名で探す</label><input id="search" class="search" type="text" inputmode="text" autocomplete="off" placeholder="例：柿生・町田・高根" value="${esc(filters.q)}"><details id="filterDetails"><summary>絞り込み・並び順 ${filters.budget||filters.walk||filters.rooms||filters.livingFloor?'（指定あり）':''}</summary><div class="filter-grid">${filterSelect('budget','諸費用込み総額',[['','指定なし'],['4000','4,000万円'],['4500','4,500万円']])}${filterSelect('walk','駅徒歩',[['','指定なし'],['10','10分以内'],['15','15分以内'],['20','20分以内']])}${filterSelect('rooms','間取り',[['','指定なし'],['3','3LDK以上'],['4','4LDK以上']])}${filterSelect('livingFloor','LDKの階',[['','指定なし'],['1','1階LDK'],['2','2階LDK'],['3','3階以上LDK']])}</div><label class="check"><input type="checkbox" id="includeUnknown" ${filters.unknown?'checked':''}>諸費用など未確認項目がある物件も表示（販売・1階LDK確認は必須）</label><label class="field">並び順<select id="sortSelect">${options([['score','暫定点順'],['new','新着順'],['price','価格が安い順'],['coverage','調査が進んだ順']],sort)}</select></label><div class="actions">${button('clear-filter','絞り込み解除')}${button('history','確認待ち・成約・履歴を表示')}</div></details><p class="tiny" id="resultCount">表示 ${arr.length}件 / 全登録 ${state.homes.length}件。借地権・成約済みは候補から除外し、履歴に保存。</p></div>
 <div id="listResults">${renderListResults(arr,pages)}</div>
 <p class="tiny">購入条件：諸費用込み4,500万円以下・徒歩20分以内または確認済みのバス乗車10分以内・1階LDK。販売・LDK階の未確認物件は履歴で確認できます。諸費用不明も仮候補です。点数は暫定評価です。</p>`;
}
function options(items,current){return items.map(([v,t])=>`<option value="${esc(v)}" ${String(v)===String(current)?'selected':''}>${esc(t)}</option>`).join('');}
function filterSelect(id,title,items){return `<label>${title}<select data-filter="${id}">${options(items,filters[id])}</select></label>`;}
function busLabel(h){if(!h.busStation&&!h.busMinutes&&!h.busStop)return '未確認';return `${h.busStation||'駅未確認'}からバス${value(h.busMinutes,'分')}・${h.busStop||'停留所未確認'}から徒歩${value(h.busStopWalk,'分')}（${hasBusAccess(h)?'経路確認済み':'経路・時間未確認'}）`;}
function card(h){const p=points(h);return `<article class="card" data-home="${esc(h.id)}"><div class="row"><div class="badges">${badge(statusLabel(h),'gray')}${state.pending[h.id]?badge('未送信','warn'):''}${h.favorite?badge('★ お気に入り'):''}</div><div class="score">${p.total??'—'}<small>適合度 / 情報充足${p.max}%</small></div></div><h3>${esc(h.name)}</h3><div class="price">${number(h.price)==null?'価格未確認':Number(h.price).toLocaleString()}${number(h.price)==null?'':'<small>万円</small>'}</div><div class="cardmeta"><span>${esc(h.station||'駅未確認')} ${h.walk!==''&&h.walk!=null?'徒歩'+esc(h.walk)+'分':''}</span><span>${esc(h.rooms||'間取り未確認')}</span>${h.busStation?'<span>'+esc(busLabel(h))+'</span>':''}<span>${esc(h.building||'階数未確認')}</span><span>${esc(livingFloorLabel(h))}</span></div><div class="tiny">${esc(h.address||'所在地未確認')}</div><div class="badges">${requirementNotes(h).slice(0,3).map(t=>badge(t,'warn')).join('')}${h.possibleDuplicateWith?.length?badge('重複の疑い','warn'):''}${!h.hazard?badge('ハザード未確認','gray'):h.hazard==='high'||h.hazard==='medium'?badge('災害リスク要確認','warn'):''}</div><div class="actions">${button('detail','詳細を見る',h.id,'details-button')}${button('favorite',h.favorite?'★':'☆',h.id)}${button('compare-toggle',comparison.has(h.id)?'✓ 比較':'＋ 比較',h.id)}</div></article>`;}
function fact(label,v){return `<div><dt>${esc(label)}</dt><dd>${esc(v)}</dd></div>`;}

function renderReview(h){
 const r=h.listingReview;
 const duplicates=Array.isArray(h.possibleDuplicateWith)?h.possibleDuplicateWith.map(findHome).filter(Boolean):[];
 return r||duplicates.length?`<section class="panel"><h3>最新の調査結果</h3>${r?`<p class="tiny">調査日：${esc(r.checkedAt||'未確認')}</p><p class="pre">${esc(r.note||'')}</p>${link(r.url,'照合した掲載ページ')}`:''}${duplicates.length?'<p class="notice">同一物件の可能性があります。確認前のため、統合せず保持しています。</p>'+duplicates.map(d=>button('detail',d.name,d.id)).join(''):''}</section>`:'';
}
function renderDetail(h){if(!h)return '<div class="empty">物件が見つかりません。</div>';
 const p=points(h),hazardUrl=h.hazardUrl||h.hazardResearch?.officialUrl||'https://disaportal.gsi.go.jp/';
 const total=number(h.price)!=null&&number(h.fees)!=null?money(Number(h.price)+Number(h.fees)):'諸費用未確認';
 return `${button('back','← 一覧に戻る','','plain back')}<div class="panel"><div class="row"><div class="badges">${badge(statusLabel(h),'gray')}${badge(tenure(h),h.landTenure==='ownership'?'':'warn')}</div>${button('favorite',h.favorite?'★ お気に入り':'☆ お気に入り',h.id)}</div><h2 style="margin-top:14px">${esc(h.name)}</h2><p class="price">${esc(money(h.price))}</p><dl class="facts">${fact('所在地',value(h.address))}${fact('交通',value(h.station)+(h.walk!==''&&h.walk!=null?' 徒歩'+h.walk+'分':''))}${fact('バス利用',busLabel(h))}${fact('バス経路の根拠',value(h.busAccessNote))}${fact('間取り',value(h.rooms))}${fact('LDKの階',livingFloorLabel(h))}${fact('LDK階の確認根拠',value(h.livingFloorNote))}${fact('建物',value(h.building))}${fact('土地面積',value(h.landArea,'㎡'))}${fact('建物面積',value(h.buildingArea,'㎡'))}${fact('諸費用',money(h.fees))}${fact('価格＋諸費用',total)}${fact('掲載・販売状況',statusLabel(h))}${fact('登録 / 更新',dateText(h.created)+' / '+dateText(h.updated))}</dl><div class="badges" style="margin-top:14px">${requirementNotes(h).map(t=>badge(t,'warn')).join('')}</div><div class="actions" style="margin-top:16px">${button('edit','情報を編集する',h.id,'')}${button('compare-toggle',comparison.has(h.id)?'✓ 比較から外す':'＋ 比較に追加',h.id)}${link(h.url,'掲載ページ')}${link(mapLink(h,''),'地図')}</div>${h.listingNote?`<p class="notice">${esc(h.listingNote)}</p>`:''}</div>
 <section class="panel"><h3>調査・評価メモ</h3><p class="pre">${esc(h.memo||'まだ調査メモがありません。')}</p>${h.documentScore!=null?`<p class="tiny">過去の資料評価：${esc(h.documentScore)}点（従来の評価履歴として保持）</p>`:''}</section>
 <section class="panel"><h3>自分のメモ</h3><p class="pre notes">${esc(h.userMemo||'内見の感想や確認したいことを残せます。')}</p>${button('edit','メモを書く',h.id)}</section>
 ${renderReview(h)}<section class="panel"><h3>ハザード・坂道</h3><p>${badge(ratings[h.hazard]||'ハザード未確認',!h.hazard||['high','medium'].includes(h.hazard)?'warn':'')}${badge(ratings[h.slope]||'坂道未確認','gray')}</p><p class="pre">${esc(h.hazardNote||h.hazardResearch?.siteAssessment||'敷地の浸水深・土砂災害区域は未確認です。')}</p>${Array.isArray(h.hazardReferences)?'<div class="actions">'+h.hazardReferences.map(r=>link(r.url,r.type+'の公式資料')).join('')+'</div>':''}${h.hazardResearch?.checkTypes?`<p class="tiny">確認対象：${esc(h.hazardResearch.checkTypes)}</p>`:''}<p class="tiny">敷地判定日：${esc(h.hazard?h.hazardCheckedAt||'未確認':'未確認')}${h.hazardResearch?.checkedAt?' / 参考資料の確認日：'+esc(h.hazardResearch.checkedAt):''}</p><p class="pre">${esc(h.slopeNote||'駅までの実際の歩行ルート・高低差は未確認です。')}</p><div class="actions">${link(hazardUrl,'公式ハザード資料')}${link('https://maps.gsi.go.jp/','地理院地図')}${link(mapLink(h,'駅'),'駅までの道')}</div><p class="tiny">未確認は減点・除外の理由にしません。「指定なし」は確認した範囲の結果です。</p></section>
 <section class="panel"><h3>暮らし・子育て</h3><h4>学校・保育園</h4><p class="pre">${esc(h.childNote||h.livingResearch?.schools||'未確認')}</p><h4>買い物・医療</h4><p class="pre">${esc(h.shopsNote||h.livingResearch?.shops||'未確認')}</p><h4>資産価値の根拠</h4><p class="pre">${esc(h.assetNote||'未確認')}</p><div class="actions">${link(mapLink(h,'小学校 保育園'),'学校・保育園')}${link(mapLink(h,'スーパー'),'スーパー')}${link(mapLink(h,'小児科 病院'),'医療')}${link(h.researchUrl,'調査の出典')}</div><p class="tiny">生活環境確認日：${esc(h.researchCheckedAt||'未確認')}。資料記載の距離と現地確認は区別しています。</p></section>
 <section class="panel"><h3>この物件の内見チェック</h3><p class="tiny">物件ごとに保存し、ログイン先に同期します。</p>${visitTasks.map((t,i)=>`<label class="check"><input type="checkbox" data-visit="${i}" data-id="${esc(h.id)}" ${h.visitChecks?.[i]?'checked':''}>${esc(t)}</label>`).join('')}</section>
 <section class="panel"><div class="row"><h3>採点内訳</h3><strong class="score">${p.total??'—'}<small>適合度 / 100</small></strong></div><p class="tiny">確認できた項目の獲得点 ${p.earned} / ${p.max}点を100点換算しています。未確認項目は採点から除外します。情報充足率 ${p.max}%：情報が少ない物件の高得点は暫定です。</p>${p.detail.map(([label,max,n])=>`<div class="score-row"><span>${esc(label)}</span><div class="bar-track"><div class="bar-fill" style="width:${n==null?0:n/max*100}%"></div></div><span>${n==null?'未確認':n+' / '+max}</span></div>`).join('')}</section>
 <section class="panel"><h3>情報源</h3>${h.sources?.length?'<ul class="source-list">'+h.sources.map(s=>`<li>${esc(s.title||'資料')}${s.pages?'・'+esc(s.pages)+'頁':''}${s.checkedAt?' / '+esc(s.checkedAt):''}${validUrl(s.url)?' <a href="'+esc(validUrl(s.url))+'" target="_blank" rel="noopener noreferrer">出典を開く ↗</a>':''}</li>`).join('')+'</ul>':'<p class="muted">'+esc(h.source==='archive'?'提供された画像・資料':h.source==='manual'?'手動登録':'掲載情報')+'</p>'}${h.landTenureNote?`<p class="tiny pre">${esc(h.landTenureNote)}</p>`:''}${h.revisionHistory?.length?'<details><summary>訂正前の記録</summary>'+h.revisionHistory.map(r=>'<p class="tiny">'+esc(dateText(r.at))+' '+esc(r.reason)+'</p><p class="tiny pre">'+esc(Object.entries(r.previous||{}).map(([k,v])=>(labels[k]||k)+'：'+String(v??'未登録')).join('\n'))+'</p>').join('')+'</details>':''}${h.researchUpdates?.length?'<details><summary>調査履歴・追加情報</summary>'+h.researchUpdates.map(r=>'<p class="tiny pre">'+esc(r.checkedAt||'')+' '+esc(r.note||(r.field?(labels[r.field]||r.field)+'の別の調査結果：'+(typeof r.candidate==='object'?JSON.stringify(r.candidate):r.candidate):r.kind||''))+'</p>'+link(r.url,'出典') ).join('')+'</details>':''}</section>
 <div class="actions">${button('archive',h.archived?'検討候補に戻す':'見送りにする（履歴に保存）',h.id,h.archived?'secondary':'plain')}${button('back','一覧に戻る')}</div>`;
}
function formField(name,type='text',opts=null,wide=false){const h=editBase||{};const val=h[name]??'';let control;if(opts){const values=opts.map(x=>x[0]);const items=val&&!values.includes(val)?[...opts,[val,val]]:opts;control=`<select name="${name}">${options(items,val)}</select>`;}else if(type==='textarea')control=`<textarea name="${name}" rows="${name==='memo'?6:3}">${esc(val)}</textarea>`;else control=`<input name="${name}" type="${type}" value="${esc(val)}" ${name==='name'?'required maxlength="200"':''} ${type==='number'?'min="0" step="any"':''}>`;return `<label class="field ${wide?'wide':''}">${esc(labels[name]||name)}${name==='name'?' *':''}${control}</label>`;}
function renderForm(h){editBase=h?clone(h):{};const r=[['','未確認'],['good','良い'],['ok','普通'],['bad','懸念あり']];return `${button('cancel-edit','← 戻る','','plain back')}<section class="panel"><h2>${h?'物件情報を編集':'物件を登録'}</h2><form id="homeForm"><div class="grid">${formField('name','text',null,true)}${formField('address','text',null,true)}${formField('station')}${formField('walk','number')}${formField('busStation')}${formField('busStop')}${formField('busMinutes','number')}${formField('busStopWalk','number')}${formField('busAccessVerified','text',[['','未確認'],['yes','根拠を確認済み']])}${formField('busAccessNote')}${formField('price','number')}${formField('fees','number')}${formField('rooms','text',null)}${formField('livingFloor','text',[['','未確認'],['1','1階LDK'],['2','2階LDK'],['3','3階以上LDK']])}${formField('building','text',[['','未確認'],['新築2階建て','新築2階建て'],['新築3階建て','新築3階建て'],['中古・その他','中古・その他']])}${formField('landArea','number')}${formField('buildingArea','number')}${formField('landTenure','text',[['unverified','未確認'],['ownership','所有権'],['leasehold','借地権'],['fixed_term_leasehold','定期借地権']])}${formField('listingStatus','text',[['unverified','販売状況未確認'],['listed','掲載確認済み'],['sold','成約済み'],['withdrawn','掲載終了'],['group','元資料・分譲地まとめ']])}${formField('url','url',null,true)}</div>
 <h3 class="form-section">メモ</h3>${formField('livingFloorNote','textarea')}${formField('userMemo','textarea')}${formField('memo','textarea')}
 <h3 class="form-section">ハザード・坂道</h3><p class="tiny">敷地を特定して確認した結果を入力してください。未確認のまま保存できます。</p>${formField('hazard','text',[['','未確認'],['safe','確認範囲で指定・浸水想定なし'],['minor','低い浸水想定等の懸念'],['medium','明確な懸念あり'],['high','重大な懸念あり']])}${formField('hazardNote','textarea')}${formField('hazardUrl','url')}${formField('hazardCheckedAt','date')}${formField('slope','text',[['','未確認'],['flat','ほぼ平坦'],['gentle','緩やかな坂'],['steep','急坂・長い坂'],['stairs','階段・非常に急な坂']])}${formField('slopeNote','textarea')}
 <h3 class="form-section">生活環境・資産価値</h3>${formField('child','text',r)}${formField('childNote','textarea')}${formField('shops','text',r)}${formField('shopsNote','textarea')}${formField('asset','text',r)}${formField('assetNote','textarea')}${formField('researchUrl','url')}${formField('researchCheckedAt','date')}
 <p id="formError" role="alert" class="notice hidden"></p><div class="sticky-actions"><button type="submit">保存する</button>${button('cancel-edit','キャンセル')}</div><p class="tiny">まず端末に保存し、GitHubへ送信します。通信できないときは未送信として残します。</p></form></section>`;}
function bindForm(){$('homeForm').addEventListener('submit',e=>{
 e.preventDefault();const changes={};for(const[k,v]of new FormData(e.target))if(!same(editBase?.[k]??'',String(v).trim()))changes[k]=String(v).trim();
 const id=selected||crypto.randomUUID(),existing=findHome(id),name=changes.name??editBase.name;
 const error=$('formError');try{
  if(!String(name||'').trim())throw Error('物件名を入力してください。');
  for(const k of ['price','walk','fees','landArea','buildingArea','busMinutes','busStopWalk'])if(changes[k]!==undefined&&changes[k]!==''&&(number(changes[k])==null||Number(changes[k])<0))throw Error('価格・徒歩・面積は0以上の数字で入力してください。');
  if(changes.busAccessVerified==='yes'&&!hasBusAccess({...editBase,...changes}))throw Error('確認済みのバス経路には駅名・停留所・乗車1〜10分・停留所からの徒歩時間を入力してください。');
  for(const k of ['url','hazardUrl','researchUrl'])if(changes[k]&&!validUrl(changes[k]))throw Error('URLはhttpまたはhttpsから入力してください。');
  const url=changes.url??editBase.url;if(url&&canonicalUrl(url)!==canonicalUrl(editBase.url)&&state.homes.some(x=>x.id!==id&&canonicalUrl(x.url)===canonicalUrl(url)))throw Error('このURLは登録済みです。同じ分譲地の別号棟なら、URLを空欄にして物件名に号棟を入れて登録してください。');
  // Compare against the form's opening state so background edits cannot silently win.
  if(existing)for(const k of Object.keys(changes))if(!same(existing[k]??'',editBase[k]??'')&&!same(existing[k],changes[k]))throw Error('編集中にデータが変わりました。一度戻って最新情報を確認してください。');
  if(!existing)Object.assign(changes,{created:now(),source:'manual',name});queuePatch(id,changes);go('detail',id);notify('端末に保存しました。GitHubへ同期します。');sync();
 }catch(e){error.textContent=e.message;error.classList.remove('hidden');}
 });}
function renderCompare(){const hs=[...comparison].map(findHome).filter(Boolean);const rows=[['物件',h=>h.name],['価格',h=>money(h.price)],['諸費用込み',h=>number(h.price)!=null&&number(h.fees)!=null?money(Number(h.price)+Number(h.fees)):'未確認'],['最寄駅',h=>value(h.station)],['徒歩',h=>value(h.walk,'分')],['バス利用',busLabel],['間取り',h=>value(h.rooms)],['LDKの階',livingFloorLabel],['LDK階の根拠',h=>h.livingFloorNote||'未確認'],['建物',h=>value(h.building)],['土地 / 建物',h=>value(h.landArea,'㎡')+' / '+value(h.buildingArea,'㎡')],['権利',tenure],['状況',statusLabel],['ハザード',h=>ratings[h.hazard]||'未確認'],['坂道',h=>ratings[h.slope]||'未確認'],['学校・保育園',h=>h.childNote||'未確認'],['買い物',h=>h.shopsNote||'未確認'],['暫定点',h=>(points(h).total??'—')+' / 情報充足'+points(h).max+'%'],['自分のメモ',h=>h.userMemo||'未入力']];return `<div class="row viewtitle"><h2>物件を比較 (${hs.length}/3)</h2>${button('compare-clear','選択解除')}</div>${hs.length?'<div class="scrolltable"><table><tbody>'+rows.map(([l,fn])=>'<tr><th scope="row">'+esc(l)+'</th>'+hs.map(h=>'<td class="pre">'+esc(fn(h))+'</td>').join('')+'</tr>').join('')+'<tr><th>詳細</th>'+hs.map(h=>'<td>'+button('detail','詳細を見る',h.id)+button('compare-toggle','外す',h.id)+'</td>').join('')+'</tr></tbody></table></div>':'<div class="empty">一覧の「＋ 比較」で、最大3件を選んでください。</div>'}<p class="tiny">表は横にスクロールできます。未確認は安全・高評価を意味しません。</p>${button('back','一覧へ戻る')}`;}
function renderSettings(){const collection=state.meta.collection;return `<h2 class="viewtitle">設定・保存状況</h2><section class="panel"><h3>同期</h3><p class="tiny">この端末の書込・再読込：${state.connectionVerifiedVersion===VERSION?'確認済み '+esc(dateText(state.connectionVerifiedAt)):'未確認（同期時に自動検証）'}${state.connectionVerificationError?' / '+esc(state.connectionVerificationError):''}</p><p>${Object.keys(state.pending).length}件の未送信編集 / 登録${state.homes.length}件</p><p class="tiny">${esc(syncMessage)}</p><div class="actions">${button('sync','今すぐ同期','','')}${button('export','バックアップを保存')}${button('import','バックアップを読み込む')}</div><p class="tiny">読み込みは既存物件と統合します。元のデータを一括削除しません。</p></section>
 ${conflicts.length?'<section class="panel"><h3>競合した編集を確認</h3><p class="tiny">同じ項目が別の場所で更新されています。保存する内容を選んでください。</p>'+[...new Set(conflicts.map(c=>c.id))].map(id=>`<div class="conflict"><strong>${esc(findHome(id)?.name||id)}</strong>${conflicts.filter(c=>c.id===id).map(c=>`<p class="pre">${esc(labels[c.field]||c.field)}<br>GitHub：${esc(typeof c.remote==='object'?JSON.stringify(c.remote):c.remote)}<br>この端末：${esc(typeof c.local==='object'?JSON.stringify(c.local):c.local)}</p>`).join('')}<div class="actions">${button('resolve-local','この端末の編集を保存',id)}${button('resolve-remote','GitHubの内容を使う',id)}</div></div>`).join('')+'</section>':''}
 <section class="panel"><h3>物件情報の更新</h3><p>${esc(collection?.description||'物件の定期検索はまだ設定されていません。')}</p><p class="tiny">${collection?.lastRun?'最終調査 '+esc(dateText(collection.lastRun)):''}${collection?.lastResult?' / '+esc(collection.lastResult):''}</p><p class="tiny">「今すぐ更新」は登録済みデータの同期です。新着物件の調査とは別です。販売終了を確認できない物件は、推測で成約済みに変更しません。</p></section>
 <section class="panel"><h3>接続を更新</h3><p class="muted">保存先：非公開の my-home-ranking</p><p class="tiny">書き込みには、このリポジトリのContentsを「Read and write」にしたトークンが必要です。既存トークンはそのまま引き継ぎます。</p><form id="tokenForm"><label class="field">新しいGitHubトークン<input type="password" autocomplete="off" required placeholder="github_pat_…"></label><button type="submit">接続を更新</button><p role="alert" class="muted"></p></form></section>
 <section class="panel"><h3>この端末</h3><p class="tiny">ログイン情報・物件・未送信の編集はこのブラウザに保存されます。ログアウト後も、未送信データは消しません。</p><div class="actions">${button('logout','ログアウト')}${button('clear-device','端末の保存データを削除','','danger')}${installPrompt?button('install','ホーム画面に追加'):''}</div><p class="tiny">Android Chromeのメニューからも「ホーム画面に追加」ができます。</p></section><p class="footer">My Home Ranking v${VERSION}・物件情報は非公開リポジトリに保存</p>`;}
function resolve(id,useLocal){const next=clone(state),e=next.pending[id];if(!e)return;for(const c of conflicts.filter(x=>x.id===id)){
 if(c.field==='record'){if(useLocal)e.isNew=true;else{delete next.pending[id];next.homes=next.homes.filter(h=>h.id!==id);}continue;}
 if(useLocal)e.base[c.field]=c.remote;else{delete e.changes[c.field];delete e.base[c.field];const h=next.homes.find(h=>h.id===id);if(h)h[c.field]=c.remote;}
 }if(next.pending[id])next.pending[id].rev++;persist(next);conflicts=conflicts.filter(x=>x.id!==id);render();sync();}
function exportData(){const blob=new Blob([JSON.stringify({app:'my-home-ranking',version:4,...state.meta,homes:state.homes,pending:state.pending},null,2)],{type:'application/json'}),a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='my-home-backup-'+new Date().toISOString().slice(0,10)+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000);}
async function importData(file){if(!file)return;try{if(file.size>10000000)throw Error('10MB以下のJSONを選んでください。');const raw=JSON.parse(await file.text()),data=parseData(Array.isArray(raw)?{homes:raw}:raw);if(!confirm(`${data.homes.length}件を統合します。同じIDの項目は読み込む内容に更新し、他の物件は残します。`))return;let next=state;for(const h of data.homes)next=enqueue(next,h.id,h);persist(next);go('rank');notify('読み込みました。同期します。');sync();}catch(e){notify('読み込み失敗：'+e.message);}finally{$('importFile').value='';}}
document.addEventListener('click',e=>{const nav=e.target.closest('[data-nav]');if(nav){if(page==='edit'&&!confirm('編集中の入力を閉じますか？'))return;go(nav.dataset.nav);return;}const b=e.target.closest('[data-action]');if(!b)return;const a=b.dataset.action,id=b.dataset.id,h=findHome(id);try{
 if(a==='detail')go('detail',id);else if(a==='edit')go('edit',id);else if(a==='add')go('edit');else if(a==='back')go(listMode);else if(a==='cancel-edit')go(selected?'detail':listMode,selected);else if(a==='history')go('history');else if(a==='favorite'&&h){queuePatch(id,{favorite:!h.favorite});render();sync();}else if(a==='compare-toggle'){if(comparison.has(id))comparison.delete(id);else if(comparison.size<3)comparison.add(id);else{notify('比較は3件までです。比較画面から物件を外してください。');return;}render();notify(`比較 ${comparison.size}/3件`);}else if(a==='compare-clear'){comparison.clear();render();}else if(a==='archive'&&h){queuePatch(id,{archived:!h.archived});go('detail',id);sync();}else if(a==='prev'||a==='next'){pageNumber+=a==='next'?1:-1;render();window.scrollTo(0,0);}else if(a==='clear-filter'){Object.assign(filters,{q:'',budget:'',walk:'',rooms:'',livingFloor:'',unknown:true,sort:'score'});pageNumber=1;render();}else if(a==='sync')sync();else if(a==='export')exportData();else if(a==='import')$('importFile').click();else if(a==='logout')logout();else if(a==='resolve-local'||a==='resolve-remote')resolve(id,a==='resolve-local');else if(a==='clear-device'){if(Object.keys(state.pending).length){notify('未送信の編集があります。先に同期するかバックアップを保存してください。');return;}if(confirm('この端末のログイン情報と保存データを削除します。GitHubの物件データは残ります。よろしいですか？')){[CACHE_KEY,TOKEN_KEY,'my-home-personal-notes-v1','my-home-favorites-v1','my-home-visit-checks-v1'].forEach(k=>localStorage.removeItem(k));sessionStorage.removeItem('my-home-ranking-private-session-v2');state=emptyState();logout();}}else if(a==='install'&&installPrompt){installPrompt.prompt();installPrompt=null;}
 }catch(err){notify(err.message);}});
let searchComposing=false;
document.addEventListener('compositionstart',e=>{if(e.target.id==='search')searchComposing=true;});
document.addEventListener('compositionend',e=>{if(e.target.id==='search'){searchComposing=false;filters.q=e.target.value;pageNumber=1;refreshListResults();}});
document.addEventListener('input',e=>{if(e.target.id==='search'&&!searchComposing&&!e.isComposing){filters.q=e.target.value;pageNumber=1;refreshListResults();}});
document.addEventListener('change',e=>{const t=e.target;if(t.dataset.filter){filters[t.dataset.filter]=t.value;pageNumber=1;render();$('filterDetails').open=true;}else if(t.id==='includeUnknown'||t.id==='sortSelect'){if(t.id==='includeUnknown')filters.unknown=t.checked;else{filters.sort=t.value;if(listMode==='new')listMode='rank';}pageNumber=1;render();$('filterDetails').open=true;}else if(t.dataset.visit!==undefined){const h=findHome(t.dataset.id);if(h){try{queuePatch(h.id,{visitChecks:{...(h.visitChecks||{}),[t.dataset.visit]:t.checked}});sync();}catch(e){notify(e.message);t.checked=!t.checked;}}}else if(t.id==='importFile')importData(t.files[0]);});
document.addEventListener('submit',e=>{if(e.target.id==='loginForm'||e.target.id==='tokenForm')login(e);});
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&page!=='edit')sync();});
window.addEventListener('online',sync);
window.addEventListener('storage',e=>{if(e.key===CACHE_KEY){const next=readJSON(localStorage,CACHE_KEY,null);if(next?.homes&&next.pending){state=next;if(page!=='edit')render();}}});
window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();installPrompt=e;if(page==='settings')render();});
if('serviceWorker' in navigator){navigator.serviceWorker.register('./sw.js',{updateViaCache:'none'}).then(r=>r.update()).catch(()=>{});}
$('version').textContent='v'+VERSION;
render();if(localStorage.getItem(TOKEN_KEY)){showPrivate();sync();}


