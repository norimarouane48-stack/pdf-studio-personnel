(() => {
  'use strict';
  const TOOLS = [
    {id:'merge',icon:'⇄',title:'Fusionner des PDF',short:'Fusionner',description:'Assemblez plusieurs PDF dans l’ordre de votre choix.',category:'MANIPULATION PDF',extensions:['pdf'],multiple:true,action:'Fusionner les PDF'},
    {id:'split',icon:'✂',title:'Extraire des pages',short:'Extraire',description:'Conservez uniquement les pages ou les plages souhaitées.',category:'MANIPULATION PDF',extensions:['pdf'],action:'Extraire les pages'},
    {id:'convocations',icon:'✉',title:'Convocations signées',short:'Convocations signées',description:'Divisez un PDF de quatre pages en quatre convocations nommées automatiquement.',category:'OUTIL MÉTIER',extensions:['pdf'],action:'Extraire les 4 convocations'},
    {id:'organize',icon:'↕',title:'Réorganiser les pages',short:'Réorganiser',description:'Changez l’ordre des pages par glisser-déposer ou avec les boutons de déplacement.',category:'MANIPULATION PDF',extensions:['pdf'],action:'Enregistrer le nouvel ordre'},
    {id:'rotate',icon:'↻',title:'Pivoter les pages',short:'Pivoter',description:'Appliquez une rotation aux pages sélectionnées ou à tout le document.',category:'MANIPULATION PDF',extensions:['pdf'],action:'Pivoter et exporter'},
    {id:'number',icon:'№',title:'Numéroter les pages',short:'Numéroter',description:'Ajoutez une numérotation discrète dans le pied de page.',category:'ÉDITION PDF',extensions:['pdf'],action:'Numéroter et exporter'},
    {id:'watermark',icon:'◈',title:'Ajouter un filigrane',short:'Filigrane',description:'Ajoutez une mention en transparence sur chaque page.',category:'ÉDITION PDF',extensions:['pdf'],action:'Ajouter le filigrane'},
    {id:'text',icon:'T',title:'Ajouter du texte',short:'Ajouter du texte',description:'Insérez du texte à une position choisie sur les pages du PDF.',category:'ÉDITION PDF',extensions:['pdf'],action:'Ajouter le texte'},
    {id:'images',icon:'▧',title:'Images en PDF',short:'Images en PDF',description:'Réunissez vos images JPG et PNG dans un PDF multipage.',category:'CONVERSION',extensions:['png','jpg','jpeg'],multiple:true,action:'Créer le PDF'},
    {id:'delete',icon:'⌫',title:'Supprimer des pages',short:'Supprimer des pages',description:'Visualisez votre document, puis sélectionnez précisément les pages à retirer.',category:'MANIPULATION PDF',extensions:['pdf'],action:'Supprimer les pages'},
    {id:'word',icon:'W',title:'Word vers PDF par lots',short:'Word vers PDF',description:'Convertissez jusqu’à 50 fichiers Word en PDF distincts, téléchargeables dans un ZIP.',category:'CONVERSION',extensions:['doc','docx'],multiple:true,action:'Convertir les Word en PDF',new:true}
  ];
  const $ = id => document.getElementById(id);
  const state = {tool:TOOLS[0], files:[], selected:new Set(), lastSelected:null, order:[], pages:[], pageTotal:0, request:0, engine:false, word:false, busy:false, moving:null, resultUrls:[]};
  const safe = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const basename = s => String(s || 'document').replace(/\.(pdf|docx?|png|jpe?g)$/i, '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim() || 'document';
  const formatBytes = n => n>1048576?(n/1048576).toFixed(2)+' Mo':Math.max(1,Math.round(n/1024))+' Ko';
  const isPdfPreview = () => state.files.length === 1 && state.tool.extensions[0] === 'pdf';
  const selectable = () => ['split','delete','rotate'].includes(state.tool.id);

  function status(msg,type='') { $('status').textContent=msg; $('status').className=type; }
  function nav() {
    const root=$('toolNav'); root.replaceChildren();
    for (const t of TOOLS) {
      const b=document.createElement('button');b.type='button';b.className='nav-tool'+(t.id===state.tool.id?' active':'');b.dataset.tool=t.id;b.setAttribute('aria-current',t.id===state.tool.id?'page':'false');
      b.innerHTML=`<span class="nav-ico" aria-hidden="true">${t.icon}</span><span>${safe(t.short)}</span>${t.new?'<span class="new">NOUVEAU</span>':''}`;
      b.addEventListener('click',()=>chooseTool(t.id)); root.appendChild(b);
    }
  }
  function option(label,id,value,description='',type='text') {
    return `<div class="option"><label for="${id}">${label}</label><input id="${id}" type="${type}" value="${safe(value)}">${description?`<small>${description}</small>`:''}</div>`;
  }
  function optionSelect(label,id,values,description='') {
    return `<div class="option"><label for="${id}">${label}</label><select id="${id}">${values.map(v=>`<option value="${safe(v[0])}">${safe(v[1])}</option>`).join('')}</select>${description?`<small>${description}</small>`:''}</div>`;
  }
  function info(s) {return `<div class="option full"><p>${s}</p></div>`;}
  function optionsFor(id){
    switch(id){
      case 'merge':return info('Ajoutez deux PDF ou davantage. Utilisez les flèches à droite des fichiers pour modifier leur ordre avant la fusion.');
      case 'split':return option('Pages à extraire','pages','1-3','Exemples : 1,3,5-8. Vous pouvez aussi cliquer directement sur les miniatures.');
      case 'convocations':return info('<strong>Ordre obligatoire des quatre pages :</strong> Titulaires, Suppléants, M. GAUTIER, M. BLANC. Le résultat est une archive ZIP avec les quatre noms de fichiers prédéfinis.');
      case 'organize':return info('Déplacez les miniatures avec la souris, ou utilisez leurs flèches « gauche » et « droite ». Toutes les pages seront enregistrées dans le nouvel ordre.');
      case 'rotate':return optionSelect('Angle de rotation','angle',[['90','90° dans le sens horaire'],['180','180°'],['270','270° dans le sens horaire']],'Aucune page sélectionnée = rotation de toutes les pages.');
      case 'number':return option('Numéro de départ','start','1','','number')+optionSelect('Position','position',[
        ['bottom-center','En bas au centre'],['bottom-left','En bas à gauche'],['bottom-right','En bas à droite'],
        ['top-center','En haut au centre'],['top-left','En haut à gauche'],['top-right','En haut à droite']
      ]);
      case 'watermark':return option('Texte du filigrane','mark','DOCUMENT DE TRAVAIL')+option('Opacité (0,05 à 1)','opacity','0.20','0,20 = filigrane discret.','number');
      case 'text':return option('Texte à ajouter','mark','Document de travail')+option('Taille de la police','fontSize','14','','number')+option('Position X (points depuis la gauche)','x','40','','number')+option('Position Y (points depuis le haut)','y','40','', 'number');
      case 'images':return info('Ajoutez plusieurs images JPEG ou PNG. Chaque image constituera une page du PDF, dans l’ordre indiqué dans la liste.');
      case 'delete':return info('Sélectionnez les pages à retirer dans l’aperçu au-dessus. Vous pouvez combiner plusieurs pages ou sélectionner une plage avec Maj + clic.');
      case 'word':return info('Téléchargez les PDF séparément ou dans un ZIP. Les PDF reprennent les noms d’origine. La mise en page peut varier selon les polices et les contenus du fichier Word.');
      default:return '';
    }
  }
  function chooseTool(id){
    const t=TOOLS.find(x=>x.id===id);if(!t || state.busy)return;
    state.tool=t;clearFiles(false);nav();
    $('topTool').textContent=t.title;$('activeIcon').textContent=t.icon;$('toolCategory').textContent=t.category;$('toolTitle').textContent=t.title;$('toolDescription').textContent=t.description;
    $('acceptedFormats').textContent=t.id==='word'?'Formats DOC et DOCX · 50 documents maximum':t.id==='images'?'Formats JPG, JPEG et PNG':'Format PDF';
    $('fileInput').accept=t.extensions.map(x=>'.'+x).join(',');$('fileInput').multiple=!!t.multiple;
    $('options').innerHTML=optionsFor(t.id);
    $('filenameOption').hidden=t.id==='word'||t.id==='convocations';
    $('process').innerHTML=`${safe(t.action)} <span aria-hidden="true">↗</span>`;
    $('previewHint').textContent=t.id==='organize'?'Déplacez les pages par glisser-déposer. Les boutons de déplacement sont aussi disponibles.':t.id==='delete'?'Ctrl + clic (⌘ sur Mac) ajoute ou retire une page. Maj + clic sélectionne une plage.':t.id==='split'?'Sélectionnez les pages à extraire ou saisissez une plage sous les miniatures.':t.id==='rotate'?'Choisissez les pages à pivoter. Sans sélection, toutes les pages seront pivotées.':'Utilisez la loupe pour voir une page en grand.';
    $('selectAll').hidden=!selectable();$('selectNone').hidden=!selectable();$('optionsStep').textContent='02';
    status('Ajoutez au moins un document pour commencer.');
    updateControls();
  }
  function clearFiles(resetStatus=true){
    if(state.busy)return;
    clearResults();
    state.request++;state.files=[];state.selected.clear();state.order=[];state.pages=[];state.pageTotal=0;state.lastSelected=null;
    $('fileInput').value='';$('filename').value='';$('fileList').replaceChildren();$('pageGrid').replaceChildren();$('previewPanel').hidden=true;$('fileActions').hidden=true;
    if(resetStatus)status('Ajoutez au moins un document pour commencer.');
    updateControls();
  }
  function allowed(f){const ext=f.name.split('.').pop().toLowerCase();return state.tool.extensions.includes(ext)}
  function appendFiles(list){
    if(state.busy)return;
    const candidates=Array.from(list||[]), accepted=candidates.filter(allowed), rejected=candidates.filter(f=>!allowed(f));
    if(!accepted.length){ if(rejected.length)status(`Format non accepté : ${rejected.map(f=>f.name).join(', ')}.`,'error'); return; }
    if(state.tool.multiple)state.files.push(...accepted);else state.files=accepted.slice(0,1);
    if(state.tool.id==='word'&&state.files.length>50){state.files.length=50;status('Limite de 50 documents Word par opération.','error');}
    if(!state.tool.multiple && accepted.length>1)status('Cet outil prend un seul PDF : seul le premier fichier a été conservé.','error');
    else if(rejected.length)status(`Fichier(s) ignoré(s) : ${rejected.map(f=>f.name).join(', ')}`,'error');
    else status(`${state.files.length} fichier(s) prêt(s) pour le traitement.`);
    if(state.files.length && !$('filename').value){$('filename').value=basename(state.files[0].name)+(state.tool.id==='merge'||state.tool.id==='images'?'_assemble':'_modifie');}
    if(state.tool.id==='merge'&&state.files.length>1) $('filename').value='documents_fusionnes';
    renderFiles();preview();updateControls();
  }
  function swapFiles(i,j){if(state.busy||j<0||j>=state.files.length)return;[state.files[i],state.files[j]]=[state.files[j],state.files[i]];renderFiles();}
  function renderFiles(){
    clearResults();
    const root=$('fileList');root.replaceChildren();
    state.files.forEach((f,i)=>{
      const line=document.createElement('div');line.className='file-item';line.innerHTML=`<div class="file-icon">${state.tool.id==='word'?'DOC':state.tool.id==='images'?'IMG':'PDF'}</div><div class="file-name"></div>`;
      const label=line.querySelector('.file-name');label.textContent=f.name;
      const meta=document.createElement('small');meta.textContent=`${formatBytes(f.size)} · Fichier ${i+1} sur ${state.files.length}`;label.appendChild(meta);
      if(state.tool.multiple){for(const [text,step,aria] of [['↑',-1,'Monter'],['↓',1,'Descendre']]){const b=document.createElement('button');b.type='button';b.className='file-ctrl';b.textContent=text;b.title=aria+' '+f.name;b.disabled=i+step<0||i+step>=state.files.length;b.addEventListener('click',()=>swapFiles(i,i+step));line.appendChild(b);}}
      const remove=document.createElement('button');remove.type='button';remove.className='file-ctrl remove';remove.title='Retirer '+f.name;remove.setAttribute('aria-label','Retirer '+f.name);remove.textContent='✕';remove.addEventListener('click',()=>{if(state.busy)return;state.files.splice(i,1);renderFiles();preview();updateControls();if(!state.files.length)status('Ajoutez au moins un document pour commencer.');});line.appendChild(remove);
      root.appendChild(line);
    });
    $('fileActions').hidden=state.files.length===0;
  }
  function updateControls(){
    const available=state.engine && (state.tool.id!=='word'||state.word);
    $('process').disabled=state.busy || !state.files.length || !available;
    $('clearFiles').disabled=state.busy;
    $('process').setAttribute('aria-busy',String(state.busy));
    const w=$('engineWarning');
    if(!state.engine){w.hidden=false;w.textContent=location.protocol==='file:'?'Le fichier HTML a été ouvert directement. Pour utiliser les 11 outils, lancez « demarrer_windows.bat » ou « demarrer_mac_linux.sh » : le moteur local doit être démarré.': 'Le moteur de traitement est inaccessible. Vérifiez que le serveur PDF Studio est démarré (voir README). Les outils restent sélectionnables, mais aucun export n’est possible sans le moteur.';}
    else if(state.tool.id==='word'&&!state.word){w.hidden=false;w.textContent='La conversion Word nécessite LibreOffice sur le serveur. Les dix autres outils PDF restent utilisables. Installez LibreOffice pour activer Word vers PDF.';}
    else w.hidden=true;
  }
  function refreshSelection(){
    for(const c of $('pageGrid').children){let on=state.selected.has(Number(c.dataset.page));c.classList.toggle('selected',on);c.setAttribute('aria-pressed',String(on));const check=c.querySelector('.check-mark');if(check)check.textContent=on?'✓':'';}
    const n=state.selected.size;
    if(isPdfPreview())$('pageCount').textContent=`${state.pageTotal} page(s) · ${n} sélectionnée(s)`;
    if(state.tool.id==='delete'&&state.files.length){status(n?`${n} page(s) à supprimer. Cliquez sur « Supprimer les pages ». `:'Sélectionnez au moins une page à supprimer.');}
    else if(state.tool.id==='split'&&n)status(`${n} page(s) sélectionnée(s) pour l’extraction.`);
  }
  function clickPage(page,event){
    if(!selectable()){openZoom(page);return;}
    if(event.shiftKey&&state.lastSelected!==null){for(let i=Math.min(state.lastSelected,page);i<=Math.max(state.lastSelected,page);i++)state.selected.add(i);}
    else if(state.tool.id==='delete'&&!event.ctrlKey&&!event.metaKey){state.selected.clear();state.selected.add(page);}
    else if(state.selected.has(page))state.selected.delete(page);
    else state.selected.add(page);
    state.lastSelected=page;refreshSelection();
  }
  function movePage(n,dir){
    let i=state.order.indexOf(n);let j=i+dir;if(i<0||j<0||j>=state.order.length)return;
    [state.order[i],state.order[j]]=[state.order[j],state.order[i]];drawPages();status('Nouvel ordre des pages enregistré.');
  }
  function drawPages(){
    const root=$('pageGrid');root.replaceChildren();
    state.order.forEach((number,idx)=>{
      const source=state.pages[number-1];if(!source)return;
      const card=document.createElement('div');card.className='page-card';card.dataset.page=number;card.setAttribute('role','group');card.setAttribute('aria-label','Page '+number);
      card.draggable=state.tool.id==='organize';
      const zoom=document.createElement('button');zoom.type='button';zoom.className='page-zoom';zoom.textContent='⌕';zoom.title='Agrandir la page '+number;zoom.setAttribute('aria-label','Agrandir page '+number);zoom.addEventListener('click',e=>{e.stopPropagation();openZoom(number);});card.append(zoom);
      if(selectable()){const check=document.createElement('span');check.className='check-mark';card.append(check);}
      const img=document.createElement('img');img.src='data:image/jpeg;base64,'+source;img.alt='Miniature de la page '+number;img.loading='lazy';card.append(img);
      const choose=document.createElement('button');choose.type='button';choose.className='page-title';choose.style.cssText='border:0;background:transparent;color:inherit;cursor:pointer';choose.textContent=(state.tool.id==='organize'?(idx+1)+' · ':'')+'Page '+number;choose.setAttribute('aria-label',(selectable()?'Sélectionner':'Agrandir')+' page '+number);choose.addEventListener('click',e=>clickPage(number,e));card.append(choose);
      card.addEventListener('click',e=>{if(e.target===card||e.target===img)clickPage(number,e)});
      if(state.tool.id==='organize'){
        card.addEventListener('dragstart',e=>{state.moving=number;e.dataTransfer.setData('text/plain',String(number));e.dataTransfer.effectAllowed='move';});
        card.addEventListener('dragover',e=>{e.preventDefault();card.classList.add('drag-target')});
        card.addEventListener('dragleave',()=>card.classList.remove('drag-target'));
        card.addEventListener('drop',e=>{e.preventDefault();e.stopPropagation();card.classList.remove('drag-target');const from=Number(e.dataTransfer.getData('text/plain'))||state.moving;const old=state.order.indexOf(from),target=state.order.indexOf(number);if(old<0||target<0||old===target)return;state.order.splice(old,1);state.order.splice(target,0,from);drawPages();status('Nouvel ordre des pages enregistré.');});
        card.addEventListener('dragend',()=>{state.moving=null;card.classList.remove('drag-target')});
        const box=document.createElement('div');box.style.cssText='display:flex;gap:6px;';for(const [icon,step,dir] of [['←',-1,'gauche'],['→',1,'droite']]){const b=document.createElement('button');b.type='button';b.className='button minor';b.style.padding='5px 10px';b.textContent=icon;b.title='Déplacer vers la '+dir;b.disabled=idx+step<0||idx+step>=state.order.length;b.addEventListener('click',e=>{e.stopPropagation();movePage(number,step)});box.append(b);}card.append(box);
      }
      root.append(card);
    });
    refreshSelection();
  }
  async function api(endpoint,options={},oneFileOnly=false){
    const body=new FormData();for(const f of oneFileOnly?state.files.slice(0,1):state.files)body.append('files',f,f.name);body.append('options',JSON.stringify(options));
    const response=await fetch(endpoint,{method:'POST',body});
    if(!response.ok){let msg='Erreur serveur '+response.status;try{msg=(await response.json()).error||msg;}catch{}throw Error(msg);}
    return response;
  }
  async function preview(){
    const token=++state.request;state.selected.clear();state.lastSelected=null;state.pages=[];state.order=[];state.pageTotal=0;
    $('pageGrid').replaceChildren();$('previewNote').textContent='';
    if(!isPdfPreview() || !state.engine){$('previewPanel').hidden=true;$('optionsStep').textContent='02';return;}
    $('previewPanel').hidden=false;$('pageCount').textContent='Chargement des miniatures…';$('optionsStep').textContent='03';
    try{
      const response=await api('/api/preview',{});const data=await response.json();if(token!==state.request)return;
      state.pages=data.pages;state.pageTotal=data.count;state.order=Array.from({length:Math.min(data.count,data.pages.length)},(_,i)=>i+1);
      if(data.truncated){$('previewNote').textContent=`Miniatures limitées aux ${data.pages.length} premières pages sur ${data.count}. Les pages supplémentaires ne peuvent pas être réorganisées depuis les miniatures.`;}
      if(state.tool.id==='convocations'&&data.count!==4)status(`Attention : ce PDF contient ${data.count} pages. Les convocations en exigent exactement quatre.`,'error');
      drawPages();
    }catch(error){if(token!==state.request)return;$('pageCount').textContent='Aperçu indisponible';$('previewNote').textContent=error.message;status(`Impossible de prévisualiser ce PDF : ${error.message}`,'error');}
  }
  async function openZoom(number){
    const dialog=$('zoomDialog');$('zoomTitle').textContent='Page '+number;$('zoomBody').innerHTML='<p class="loading-preview">Chargement de la page…</p>';dialog.showModal();
    try{const response=await api('/api/page',{page:number},true);const data=await response.json();if(!dialog.open)return;const img=new Image();img.src='data:image/jpeg;base64,'+data.image;img.alt='Aperçu agrandi de la page '+number;$('zoomBody').replaceChildren(img);}
    catch(e){$('zoomBody').textContent='Impossible de charger la page : '+e.message;}
  }
  function downloadBlob(data,filename){const url=URL.createObjectURL(data);const a=document.createElement('a');a.style.display='none';a.href=url;a.download=filename;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),20000);}
  function clearResults() {
    for (const url of state.resultUrls) URL.revokeObjectURL(url);
    state.resultUrls=[];
    $('downloads').replaceChildren();
    $('results').hidden=true;
  }
  function resultLink(blob, filename, label=filename) {
    const url=URL.createObjectURL(blob);
    state.resultUrls.push(url);
    const link=document.createElement('a');
    link.className='button minor';
    link.href=url;
    link.download=filename;
    link.textContent=label;
    $('downloads').append(link);
  }
  async function wordDownloads(blob, filename) {
    if (blob.type==='application/pdf') {
      resultLink(blob,filename);
    } else {
      // The server writes stored ZIP entries with sizes in their local headers.
      const buffer=await blob.arrayBuffer();
      const data=new DataView(buffer);
      const utf8=new TextDecoder();
      resultLink(blob,filename,'Télécharger le ZIP');
      let offset=0;
      while (offset+30<=data.byteLength && data.getUint32(offset,true)===0x04034b50) {
        const size=data.getUint32(offset+18,true);
        const nameLength=data.getUint16(offset+26,true);
        const extraLength=data.getUint16(offset+28,true);
        const nameOffset=offset+30;
        const start=nameOffset+nameLength+extraLength;
        const end=start+size;
        if (end>data.byteLength || data.getUint16(offset+8,true)!==0) throw Error('Archive PDF illisible.');
        const name=utf8.decode(new Uint8Array(buffer,nameOffset,nameLength));
        resultLink(blob.slice(start,end,'application/pdf'),name);
        offset=end;
      }
      if (!offset) throw Error('L’archive ne contient aucun PDF.');
    }
    $('results').hidden=false;
  }
  async function process(){
    if(!state.files.length||!state.engine||state.busy)return;
    clearResults();state.busy=true;updateControls();status('Traitement en cours…');
    try{
      const value=id=>$(id)?.value;
      const name=basename(value('filename')||state.files[0].name);
      const opts={tool:state.tool.id,name,selected:Array.from(state.selected),order:state.tool.id==='organize'?state.order:[],angle:value('angle'),pages:value('pages'),start:value('start'),position:value('position'),mark:value('mark'),opacity:value('opacity'),x:value('x'),y:value('y'),fontSize:value('fontSize')};
      if(state.tool.id==='split'&&state.selected.size)opts.pages=Array.from(state.selected).sort((a,b)=>a-b).join(',');
      if(state.tool.id==='delete'&&!state.selected.size)throw Error('Sélectionnez au moins une page à supprimer.');
      if(state.tool.id==='delete'&&state.selected.size>=state.pageTotal)throw Error('Vous ne pouvez pas supprimer toutes les pages.');
      if(state.tool.id==='organize'&&state.pageTotal>state.pages.length)throw Error('Pour réorganiser ce document, réduisez-le à 100 pages maximum.');
      if(state.tool.id==='word'&&!state.word)throw Error('LibreOffice n’est pas installé sur le serveur.');
      const response=await api('/api/process',opts);
      const blob=await response.blob();const disp=response.headers.get('Content-Disposition')||'';
      const star=/filename\*=UTF-8''([^;]+)/i.exec(disp);
      const fallback=/filename="([^"]+)"/i.exec(disp);
      let filename=star?decodeURIComponent(star[1]):fallback?fallback[1]:name+'.pdf';
      if(!/\.(pdf|zip)$/i.test(filename))filename+=blob.type==='application/zip'?'.zip':'.pdf';
      if (state.tool.id==='word') {
        await wordDownloads(blob,filename);
        status('Conversion terminée. Vos PDF sont prêts à télécharger.','success');
      } else {
        downloadBlob(blob,filename);
        status(`Téléchargement de « ${filename} » lancé.`,'success');
      }
    }catch(e){status(e.message,'error');}
    finally{state.busy=false;updateControls();}
  }
  async function health(){
    try{const result=await fetch('/api/health',{cache:'no-store'});if(!result.ok)throw Error('Moteur hors ligne');const h=await result.json();state.engine=!!h.ready;state.word=!!h.word;}
    catch{state.engine=false;state.word=false;}
    $('healthDot').className='dot '+(state.engine?'ready':'failed');$('healthLabel').textContent=state.engine?'Moteur documentaire disponible':'Moteur hors ligne';
    updateControls();if(isPdfPreview()&&state.engine)preview();
  }
  function init(){
    $('dropArea').addEventListener('click',e=>{if(!e.target.closest('#browse'))$('fileInput').click()});
    $('dropArea').addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();$('fileInput').click();}});
    $('browse').addEventListener('click',e=>{e.stopPropagation();$('fileInput').click();});
    $('fileInput').addEventListener('change',e=>{appendFiles(e.target.files);e.target.value='';});
    for(const event of ['dragenter','dragover'])$('dropArea').addEventListener(event,e=>{if(e.dataTransfer.types.includes('Files')){e.preventDefault();$('dropArea').classList.add('dragging');}});
    for(const event of ['dragleave','drop'])$('dropArea').addEventListener(event,e=>{e.preventDefault();$('dropArea').classList.remove('dragging');});
    $('dropArea').addEventListener('drop',e=>{e.preventDefault();appendFiles(e.dataTransfer.files);});
    window.addEventListener('dragover',e=>{if(e.dataTransfer.types.includes('Files'))e.preventDefault();});
    window.addEventListener('drop',e=>{if(e.dataTransfer.files.length){e.preventDefault();if(!e.target.closest('#dropArea'))appendFiles(e.dataTransfer.files);}});
    $('addMore').addEventListener('click',()=>$('fileInput').click());$('clearFiles').addEventListener('click',()=>clearFiles());
    $('selectAll').addEventListener('click',()=>{state.selected=new Set(state.order);refreshSelection();});$('selectNone').addEventListener('click',()=>{state.selected.clear();refreshSelection();});
    $('process').addEventListener('click',process);$('zoomClose').addEventListener('click',()=>$('zoomDialog').close());
    $('zoomDialog').addEventListener('click',e=>{if(e.target===$('zoomDialog'))$('zoomDialog').close();});
    chooseTool('merge');health();
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});else init();
})();
