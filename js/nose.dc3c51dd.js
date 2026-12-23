(() => {
  'use strict';
  /* ---- null-safe DOM helpers -------------------------------------------
     The home shell and the app shell now contain different markup, so a
     given element may legitimately be absent. These helpers make that a
     no-op instead of a TypeError, and step() isolates each init phase so a
     failure in one feature can never blank the page. */
  function $id(id){ return typeof id==='string' ? document.getElementById(id) : id; }
  function on(id,ev,fn,opts){ const el=$id(id); if(el) el.addEventListener(ev,fn,opts); return !!el; }
  function each(sel,fn){ document.querySelectorAll(sel).forEach(fn); }

  /* ---- error reporting -------------------------------------------------
     A JS failure on someone's device used to be completely invisible to us.
     This reports the minimum needed to locate a bug (message, file, line,
     which page) and nothing about the person. Rate-limited to 3 per page
     load so a render loop cannot spam the endpoint, and wrapped so the
     reporter can never itself throw. */
  (function(){
    var sent=0, MAX=3;
    function report(kind,detail){
      if(sent>=MAX) return; sent++;
      try{
        var payload=JSON.stringify({
          kind:kind,
          message:String(detail.message||'').slice(0,300),
          source:String(detail.source||'').slice(0,200),
          line:detail.line||null,
          col:detail.col||null,
          page:location.pathname,
          ua:navigator.userAgent.slice(0,180)
        });
        if(navigator.sendBeacon){
          navigator.sendBeacon('/api/client-error', new Blob([payload],{type:'application/json'}));
        } else {
          fetch('/api/client-error',{method:'POST',headers:{'Content-Type':'application/json'},body:payload,keepalive:true}).catch(function(){});
        }
      }catch(e){ /* reporting must never break the page */ }
    }
    window.addEventListener('error',function(e){
      report('error',{message:e.message,source:e.filename,line:e.lineno,col:e.colno});
    });
    window.addEventListener('unhandledrejection',function(e){
      var r=e.reason;
      report('unhandledrejection',{message:(r&&(r.message||r))||'unknown'});
    });
    window.__noseReport=report;
  })();

  function step(name,fn){ try{ fn(); }catch(err){ if(window.console&&console.warn) console.warn('[NOSE] '+name+' skipped:',err&&err.message); if(window.__noseReport) window.__noseReport('init:'+name,{message:err&&err.message,source:err&&err.stack}); } }


    /* The six aroma families, a profile's share in each, and the bar that
       shows them - FAMILIES, FAMILY_ORDER, familyShares and renderBar - live
       in js/aroma-bar.*.js, which the page loads after js/match-math and
       before this file, so that the app and the dispensary widget draw one
       bar. Moved there verbatim on 2026-10-08. PARSER-HANDOFF s14. */
    const { FAMILIES, FAMILY_ORDER, familyShares, renderBar } = window.NoseBar;
    const { reportAge } = window.NoseBar;
    /* The matching algorithm - TERPENES, the spec-compliance rules
       (sanitizeTerps), normalize, averageProfiles, cosine and matchBand - lives
       in js/match-math.*.js, which the page loads before this file, so that the
       app and scripts/drift.js run one copy of it. So does shownScore, the one
       way a score becomes the number on the page or in a feedback vote: floored,
       not rounded, to keep the number in the score's band. PARSER-HANDOFF s13. */
    const { TERPENES, normalize, averageProfiles, cosine, matchBand, shownScore } = window.NoseMatch;

    const PROFILES = [
      {id:'lemon-tart',name:'Lemon Tart Pucker',subtitle:'Earthy-spice with citrus lift',terps:{myrcene:.59,caryophyllene:.299,limonene:.153,humulene:.0954,bisabolol:.0869,linalool:.0484,pinene_b:.0232}},
      {id:'cold-creek',name:'Cold Creek Kush',subtitle:'Citrus-forward, earthy and spice',terps:{limonene:.718,myrcene:.416,caryophyllene:.357,pinene_b:.12,humulene:.117,fenchol:.0973,linalool:.0843,pinene_a:.0833,terpineol:.0831,ocimene:.0676,bisabolol:.0649,camphene:.0204,nerolidol:.0195}},
      {id:'forest-window',name:'Forest Window',subtitle:'Pine-forward with herbal lift',terps:{pinene_a:.42,pinene_b:.31,terpinolene:.22,ocimene:.12,limonene:.13,caryophyllene:.18,myrcene:.19}},
      {id:'violet-hour',name:'Violet Hour',subtitle:'Floral, citrus and soft spice',terps:{linalool:.31,bisabolol:.17,limonene:.29,caryophyllene:.21,myrcene:.16,terpineol:.12,nerolidol:.08}},
      {id:'pepper-grove',name:'Pepper Grove',subtitle:'Spice-forward with earthy depth',terps:{caryophyllene:.53,humulene:.22,myrcene:.41,limonene:.18,pinene_a:.10,linalool:.06}}
    ];

    /* The home page's desk (js/hero) shows these same jars; it reads them here
       so that there is one list of samples. */
    window.NoseSamples = PROFILES;

    const state = {
      heroPalate:'lemon-tart', heroCandidate:'cold-creek',
      palateIds:['lemon-tart'], appCandidate:'cold-creek',
      saved:loadSaved(),
      starter:loadStarter(), starterOpen:false,
      compared:[]   // the jar met through "Compare with my palate": kept for this visit, never saved
    };
    state.palateIds=savedPalate();

    /* Your palate is every jar in Saved palate, and a new jar is compared with
       it (the owner, 2026-11-19); the sample stands in while nothing is saved.
       Until then each visit's palate was the sample, and a scanned jar joined it. */
    function savedPalate(){ const liked=state.saved.filter(isLiked); return liked.length ? liked.map(profile=>profile.id) : state.starter.picks.length ? [] : ['lemon-tart']; }

    /* ---- Batches (2026-12-22) ------------------------------------------------
       A saved jar IS one batch: one lab report, its own terpene profile, dates
       and thumbs up or down. The list and its key (nose-palate-v1) are as they
       were; a jar only gained optional fields, so a jar saved before is already
       one batch, nothing is rewritten on load, and older code reads the list
       still. A strain is only a heading: the saved batches with one name, worked
       out when drawn. A name proves nothing (PARSER-HANDOFF s4), so it groups
       and never scores. PARSER-HANDOFF s13, "Several batches of one strain". */
    /* Only a thumbs down leaves the palate: a jar saved before thumbs existed
       was added to the palate by hand, so it still counts. */
    function isLiked(jar){ return jar.liked!==false; }
    /* Case and spaces do not split a strain. Not slugify(), which gives every
       name without Latin letters the same slug. */
    function strainKey(name){ return String(name).normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase(); }
    function printed(value){ return typeof value==='string' ? value.trim().slice(0,120) : ''; }
    function isoDay(value){ return typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value) ? value : ''; }
    function batchDay(jar){ return isoDay(jar.testedOn)||isoDay(jar.reportOn); }
    /* The saved batches by strain, in the order the strains were first saved.
       Within one: by test day, oldest first, then those with no day as saved. */
    function strainGroups(){
      const groups=new Map();
      state.saved.forEach(jar=>{
        const key=strainKey(jar.name);
        if(!groups.has(key)) groups.set(key,{key,name:jar.name,batches:[]});
        groups.get(key).batches.push(jar);
      });
      groups.forEach(group=>group.batches.sort((a,b)=>{
        const x=batchDay(a)||'9999', y=batchDay(b)||'9999';
        return x<y?-1:x>y?1:0;
      }));
      return [...groups.values()];
    }
    function batchesNamed(name){ const key=strainKey(name), group=strainGroups().find(g=>g.key===key); return group?group.batches:[]; }
    /* What tells one batch from another: the lab's batch number, else the day,
       else its place in the list. */
    function batchLabel(jar){
      if(printed(jar.batch)) return `Batch ${printed(jar.batch)}`;
      const dated=testDate(jar);
      if(dated) return `${dated.label} ${dayText(dated.age).split(' \u00b7 ')[0]}`;
      const at=batchesNamed(jar.name).findIndex(b=>b.id===jar.id);
      return at<0?'new batch':`saved batch ${at+1}`;
    }
    /* A jar's name, with its batch when another saved jar has the same name. */
    function jarName(jar){ return !PROFILES.includes(jar)&&batchesNamed(jar.name).some(b=>b.id!==jar.id) ? `${jar.name} (${batchLabel(jar)})` : jar.name; }
    /* How one batch's aroma families differ from another's: the largest three
       differences, in points of share, from the shares the bars draw. */
    function batchShift(from,to){
      const a=familyShares(from.terps), b=familyShares(to.terps);
      const moved=FAMILY_ORDER.map(key=>[key,b[key]-a[key]]).filter(([,d])=>Math.round(d*100)!==0)
        .sort((x,y)=>Math.abs(y[1])-Math.abs(x[1])).slice(0,3);
      return moved.length?moved.map(([key,d])=>`${FAMILIES[key].label} ${signedPoints(d)}`).join(', '):'the same balance of families';
    }
    /* One report saved twice would count twice in the palate. A lab's own ID
       names a report; without one, the lab, the batch and every value agree. */
    function sameReport(a,b){
      if(!printed(a.lab)||printed(a.lab)!==printed(b.lab)) return false;
      if(printed(a.labId)||printed(b.labId)) return printed(a.labId)===printed(b.labId);
      const values=jar=>JSON.stringify(Object.entries(jar.terps).sort());
      return !!printed(a.batch)&&printed(a.batch)===printed(b.batch)&&values(a)===values(b);
    }
    /* Every way a jar is saved ends here. Gives what to tell the person. */
    function saveBatch(jar){
      const twin=state.saved.find(saved=>sameReport(saved,jar));
      if(twin) return {saved:false,text:`This lab report is already saved, as ${jarName(twin)}. Nothing was added.`};
      jar.liked=true;
      state.saved.push(jar);
      const persisted=persistSaved(), count=batchesNamed(jar.name).length;
      state.palateIds=savedPalate();
      return {saved:true,text:`${jar.name} was added to your palate ${persisted?'and saved in this browser':'for this session'}.${count>1?` You now have ${count} batches of it.`:''}`};
    }
    /* The account copy of a jar: these fields and no others. A field the jar
       does not have is not sent. The product form and the report's address stay
       in this browser. palate-sync.js keeps the same list, and the privacy page
       names it. */
    function accountCopy(jar){
      const copy={id:jar.id,name:jar.name,subtitle:jar.subtitle,terps:jar.terps};
      if(typeof jar.liked==='boolean') copy.liked=jar.liked;
      ['lab','labId','batch'].forEach(key=>{ if(printed(jar[key])) copy[key]=printed(jar[key]); });
      ['testedOn','reportOn'].forEach(key=>{ if(isoDay(jar[key])) copy[key]=jar[key]; });
      return copy;
    }
    /* A jar that is not a sample, saved or being compared is undefined, never
       another jar: until 2026-11-14 it was read as the first sample
       (PARSER-HANDOFF s13, "A jar that is gone"). */
    function profileById(id){ return [...PROFILES,...state.saved,...state.compared].find(profile=>profile.id===id); }
    /* After Delete, Import, Remove and Load from account: the palate is every
       jar still saved, a compared jar that is gone gives way to the default
       sample, and the chips and the result are drawn again. */
    function dropMissingJars(){
      state.palateIds=savedPalate();
      if(!profileById(state.appCandidate)) state.appCandidate='cold-creek';
      if($id('palateSamples')) step('samples after a jar left',renderSampleButtons);
      if($id('fullResult')) step('result after a jar left',updateFullResult);
    }
    /* ---- Starter picks (2026-12-22): one to three aroma families a new
       shopper picks before they have a jar. They are not a palate. While no
       liked jar is saved and no sample is chosen, a jar is compared with the
       picks; the first liked jar takes over whole, with no blend, so palateVector() and
       every score made from real jars are untouched. A family is all a pick
       says, so the score is cosine() over the six family shares: spreading a
       pick over compounds would make up a lab reading.
       Kept under their own key, never in state.saved, so Export and Save to
       account cannot carry them; a result made from them takes no vote.
       PARSER-HANDOFF s13, "Starter picks". */
    const MAX_PICKS=3;
    function loadStarter(){
      try{
        const parsed=JSON.parse(localStorage.getItem('nose-starter-v1')||'{}')||{};
        const picks=Array.isArray(parsed.picks)?parsed.picks:[];
        return {picks:FAMILY_ORDER.filter(key=>picks.includes(key)).slice(0,3),skipped:parsed.skipped===true};
      }catch{ return {picks:[],skipped:false}; }
    }
    function setStarter(picks,skipped){
      state.starter={picks:DESK_ORDER.filter(key=>picks.includes(key)),skipped};
      try{ localStorage.setItem('nose-starter-v1',JSON.stringify(state.starter)); }catch{ /* kept for this visit */ }
      state.starterOpen=false;
      state.palateIds=savedPalate();
      updateSavedSummary();   // it says what stands in when every saved batch is down
      showClosestSample();
    }
    function starterInUse(){ return !state.saved.some(isLiked)&&!state.palateIds.length&&state.starter.picks.length>0; }
    function pickNames(joiner){ return state.starter.picks.map(key=>FAMILIES[key].label).join(joiner); }
    /* The picks as a profile the desk and the family table can draw: equal
       parts, each held by one compound of its family. Only its family shares
       are ever read. */
    function picksProfile(picks){ return Object.fromEntries(picks.map(key=>[Object.keys(TERPENES).find(terp=>TERPENES[terp].family===key),1])); }
    function starterScore(jar){ return cosine(familyShares(picksProfile(state.starter.picks)),familyShares(jar.terps)); }
    function closestSample(){ return PROFILES.reduce((best,jar)=>starterScore(jar)>starterScore(best)?jar:best); }
    /* A sample being compared gives way to the sample closest to the picks; a
       jar the shopper brought never does. */
    function showClosestSample(){ if(starterInUse()&&PROFILES.some(jar=>jar.id===state.appCandidate)) state.appCandidate=closestSample().id; }
    function describeStarter(jar){
      const shares=familyShares(jar.terps), part=Math.round(state.starter.picks.reduce((sum,key)=>sum+shares[key],0)*100);
      const closest=closestSample().id===jar.id?` ${jar.name} is the closest of the ${PROFILES.length} sample jars.`:'';
      return `${pickNames(' and ')} ${state.starter.picks.length===1?'makes':'make'} up ${part}% of the measured aroma of this jar.${closest} This compares aroma families only. Add a jar you like to compare full lab profiles.`;
    }

    let starterDraft=new Set();
    function drawStarterDraft(){
      each('#starterKeys .note-btn',btn=>btn.setAttribute('aria-pressed',String(starterDraft.has(btn.dataset.family))));
      $id('starterUseButton').disabled=!starterDraft.size;
      renderDesk('starterBar',picksProfile([...starterDraft]));
    }
    /* The block above the ways in: the picker, or one line once it is answered,
       or nothing once a liked jar is saved. With every saved batch down it is
       there only for picks already made, as they stand in then. */
    function renderStarter(){
      const block=$id('starterBlock'); if(!block) return;
      const {picks,skipped}=state.starter, answered=picks.length>0||skipped, open=state.starterOpen||!answered;
      block.hidden=state.saved.length>0&&(state.saved.some(isLiked)||!picks.length);
      if(open&&$id('starterPicker').hidden){ starterDraft=new Set(picks); $id('starterLimit').textContent=''; $id('starterPicker').hidden=false; }
      $id('starterPicker').hidden=!open; $id('starterLine').hidden=open;
      $id('starterSkipButton').textContent=answered?'Cancel':'Skip';
      $id('starterRemoveButton').hidden=!picks.length;
      $id('starterChangeButton').textContent=picks.length?'Change picks':'Pick aromas';
      $id('starterSaid').textContent=!picks.length?'No aromas picked.':`Your picks: ${pickNames(', ')}.${starterInUse()?'':' Not used while a sample jar is your palate.'}`;
      if(open) drawStarterDraft();
    }
    function wireStarter(){
      const keys=$id('starterKeys');
      DESK_ORDER.forEach(key=>{
        const btn=document.createElement('button'); btn.type='button'; btn.className='note-btn'; btn.dataset.family=key; btn.setAttribute('aria-pressed','false');
        const tick=document.createElement('span'); tick.className='note-tick'; tick.setAttribute('aria-hidden','true'); tick.textContent='✓';
        btn.append(tick,document.createTextNode(FAMILIES[key].label)); keys.append(btn);
      });
      keys.addEventListener('click',event=>{
        const btn=event.target.closest('.note-btn'); if(!btn) return;
        const key=btn.dataset.family, full=!starterDraft.has(key)&&starterDraft.size>=MAX_PICKS;
        $id('starterLimit').textContent=full?'Up to three. Press one you picked to remove it.':'';
        if(full) return;
        if(!starterDraft.delete(key)) starterDraft.add(key);
        drawStarterDraft();
      });
      const redraw=()=>{ renderSampleButtons(); updateFullResult(); };
      const reopen=()=>{ redraw(); keys.querySelector('.note-btn').focus(); };
      on('starterUseButton','click',()=>{
        setStarter([...starterDraft],false); redraw();
        $id('resultTitle').focus({preventScroll:true}); $id('fullResult').scrollIntoView({block:'start'});
      });
      on('starterSkipButton','click',()=>{
        if(state.starterOpen) state.starterOpen=false; else setStarter([],true);
        redraw(); $id('starterChangeButton').focus();
      });
      on('starterChangeButton','click',()=>{ state.starterOpen=true; reopen(); });
      on('starterRemoveButton','click',()=>{ setStarter([],false); reopen(); if($id('starterBlock').hidden) $id('resultTitle').focus({preventScroll:true}); });
    }

    function topFamilies(values){ return Object.entries(familyShares(values)).sort((a,b)=>b[1]-a[1]); }
    /* The smallest count of the 15 compounds among the jars compared: each jar
       in the palate, and the new jar. Until 2026-11-14 the palate was counted
       after averaging - the union across its jars - so three sparse jars could
       read High. An empty jar is skipped, as averageProfiles() skips it.
       PARSER-HANDOFF s13, "The method page says what the code does". */
    function confidence(profiles){ const counts=profiles.map(profile=>Object.keys(normalize(profile.terps)).length).filter(Boolean); const min=counts.length?Math.min(...counts):0; if(min>=9) return 'High — broad measured panels'; if(min>=5) return 'Moderate — useful but incomplete'; return 'Low — few measured compounds'; }
    function slugify(value){ return String(value).toLowerCase().trim().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,60) || 'saved-profile'; }

    function describeMatch(a,b,score){
      const topA=topFamilies(a.terps), topB=topFamilies(b.terps);
      const shared=topA.filter(([key])=>familyShares(b.terps)[key]>.10).slice(0,2).map(([key])=>FAMILIES[key].label.toLowerCase());
      const candidateTop=FAMILIES[topB[0][0]].label.toLowerCase();
      const sameTop=topA[0][0]===topB[0][0];
      const band=matchBand(score)[1];
      if(band==='Strong') return `Very similar measured proportions with a shared ${shared.join(' and ')} backbone.`;
      if(band==='Good') return `Related aroma shape${shared.length ? ` with shared ${shared.join(' and ')} notes` : ''}. The new jar leans more ${candidateTop}.`;
      if(band==='Moderate') return `Some overlap, but the dominant balance changes${sameTop ? ' within the same leading family' : ' to a different leading family'}.`;
      return `The measured profile points in a different direction, led by ${candidateTop}.`;
    }

    /* The match result, and the home page's comparison, show each profile on the desk (js/hero's NoseDesk): a
       column per family, lit to the family's share of the profile. Without
       NoseDesk it falls back to the bar. DESIGN.md, "The desk". */
    const DESK_ORDER=['citrus','earthy','spice','pine','floral','herbal'];
    const DESK_FULL=.6;   /* the share that lights a whole column */
    const desks={};
    function renderDesk(id,values){
      const element=document.getElementById(id); if(!element) return;
      if(!window.NoseDesk) return renderBar(id,values);
      if(!desks[id]){
        const canvas=document.createElement('canvas'); canvas.className='result-eq'; canvas.setAttribute('aria-hidden','true');
        element.replaceChildren(canvas); desks[id]=window.NoseDesk.create(canvas);
        if(!desks[id]){ delete desks[id]; return renderBar(id,values); }
      }
      const shares=familyShares(values);
      element.setAttribute('role','img');
      element.setAttribute('aria-label',`Aroma profile: ${DESK_ORDER.filter(key=>shares[key]>.001).map(key=>`${FAMILIES[key].label} ${Math.round(shares[key]*100)}%`).join(', ') || 'no values'}`);
      desks[id].set(DESK_ORDER.map(key=>shares[key]||0),DESK_FULL);
    }

    function updateHero(){
      const a=profileById(state.heroPalate), b=profileById(state.heroCandidate);
      const score=cosine(normalize(a.terps),normalize(b.terps));
      renderDesk('heroPalateBar',a.terps); renderDesk('heroCandidateBar',b.terps);
      document.getElementById('heroScore').textContent=shownScore(score);
      document.getElementById('heroScoreLabel').textContent=matchBand(score)[0];
      document.getElementById('heroScoreCopy').textContent=describeMatch(a,b,score);
    }

    function populateSelect(selectId,selected){
      const select=document.getElementById(selectId); select.replaceChildren();
      PROFILES.forEach(profile=>{ const option=document.createElement('option'); option.value=profile.id; option.textContent=profile.name; option.selected=profile.id===selected; select.append(option); });
    }

    function renderFamilies(){
      const makeCard=(key,detail=false)=>{
        const family=FAMILIES[key];
        const article=document.createElement(detail?'article':'a');
        article.className=detail?'card article-card':'family-card';
        if(!detail){ article.href=`/aromas/${key}/`; }
        const figure=document.createElement('figure');
        figure.className='family-figure';
        /* <picture> with AVIF -> WebP -> JPEG. Intrinsic dimensions are set so
           the card reserves space and does not shift layout as images arrive. */
        const picture=document.createElement('picture');
        const stem=family.image.replace(/\.jpg$/,'');
        [['image/avif','.avif'],['image/webp','.webp']].forEach(([type,ext])=>{
          const source=document.createElement('source');
          source.type=type; source.srcset=stem+ext; picture.append(source);
        });
        const img=document.createElement('img');
        img.src=family.image;
        img.alt=family.alt;
        img.loading='lazy';
        img.decoding='async';
        if(family.width) img.width=family.width;
        if(family.height) img.height=family.height;
        picture.append(img);
        figure.append(picture);
        const swatch=document.createElement('div'); swatch.className='family-swatch'; swatch.style.background=family.color;
        const heading=document.createElement(detail?'h2':'h3'); heading.textContent=family.label;
        const description=document.createElement('p'); description.textContent=family.description;
        article.append(figure,swatch,heading,description);
        if(detail){
          const notes=document.createElement('p');
          notes.className='mono';
         
          notes.style.margin='14px 0 0';
          notes.textContent=family.alt.replace(/\.$/,'');
          const compounds=document.createElement('p'); compounds.className='mono'; compounds.style.marginTop='18px'; compounds.textContent=`Common panel signals: ${family.compounds.join(' · ')}`;
          article.append(notes, compounds);
        } else {
          const link=document.createElement('span'); link.className='family-link'; link.textContent='Learn more'; article.append(link);
        }
        return article;
      };
      ['homeFamilyCards','allFamilyCards'].forEach(id=>{ const node=$id(id); if(node) node.replaceChildren(...FAMILY_ORDER.map(key=>makeCard(key,false))); });
      const details=$id('familyDetails'); if(details) details.replaceChildren(...FAMILY_ORDER.map(key=>makeCard(key,true)));
    }

    function palateProfiles(){ return state.palateIds.map(id=>profileById(id)).filter(Boolean); }
    function palateVector(){ return averageProfiles(palateProfiles()); }
    /* Two batches of one strain are named once, with their count. */
    function palateLabel(){ const strains=new Map(); palateProfiles().forEach(jar=>{ const key=strainKey(jar.name), seen=strains.get(key); if(seen) seen.count++; else strains.set(key,{first:jar.name,count:1}); });
      const n=[...strains.values()].map(s=>({name:s.count>1?`${s.first} (${s.count} batches)`:s.first})); if(!n.length) return 'No jars selected';
      if(n.length===1) return n[0].name; if(n.length===2) return n[0].name+' + '+n[1].name;
      return n[0].name+' + '+(n.length-1)+' more'; }
    function renderSampleButtons(){
      /* Saved jars were previously never rendered as chips, so anything the user
         saved became unreachable in the picker. They are included now. */
      const all=[...PROFILES,...state.saved];
      const shown={palate:all.filter(isLiked),candidate:all};   // a batch with a thumbs down is not offered as a favorite
      const build=(containerId,mode)=>{
        const container=document.getElementById(containerId); container.replaceChildren();
        shown[mode].forEach(profile=>{
          const button=document.createElement('button'); button.type='button'; button.className='sample-chip';
          button.dataset.profile=profile.id; button.dataset.mode=mode;
          const on = mode==='palate' ? state.palateIds.includes(profile.id) : state.appCandidate===profile.id;
          button.setAttribute('aria-pressed',String(on));
          if(mode==='palate') button.setAttribute('aria-label',(on?'Remove ':'Add ')+jarName(profile)+(on?' from':' to')+' your palate');
          const strong=document.createElement('strong'); strong.textContent=jarName(profile);
          const span=document.createElement('span'); span.textContent=profile.subtitle;
          button.append(strong,span); container.append(button);
        });
      };
      build('palateSamples','palate'); build('candidateSamples','candidate');
      const sum=document.getElementById('palateSummaryLine');
      if(sum) sum.textContent = state.palateIds.length
        ? 'Palate = average of '+state.palateIds.length+' jar'+(state.palateIds.length===1?'':'s')+': '+palateLabel()
        : starterInUse() ? `Based on your picks: ${pickNames(' + ')}. Select a jar to use it instead.`
        : 'Select one or more jars you like. Your palate is their averaged aroma shape.';
      renderStarter();
    }

    /* -------- Match feedback loop --------------------------------------
       The score is explicitly a hypothesis; this is the instrument that lets
       us test it. Each vote is posted to a serverless endpoint with just
       enough context to be useful and nothing that identifies the user.
       If the endpoint is absent (e.g. this static prototype), votes are
       queued in memory and the UI still acknowledges — the loop degrades
       gracefully instead of throwing. */
    let feedbackContext=null;
    /* Smell words a vote may carry: up to three, from this fixed list, in
       this order (slug, then the button's label). A lab report measures
       terpenes, and research ties gas, skunk, savory and many sweet notes to
       compounds terpene panels do not include, so a word beside "Didn't
       match" says which smell the matching missed. A vote sends the chosen
       slugs in this list's order, [] when none - never anything typed, as
       nothing here is typed. netlify/functions/match-feedback.js holds the
       same slugs as NOTES, and test/match-feedback-test.js checks the two
       lists match. PARSER-HANDOFF s13, "Smell words on a vote". */
    const SMELL_NOTES=[
      ['gas','Gas or fuel'],['skunk','Skunk'],['savory','Savory or garlic'],['chemical','Chemical'],
      ['sweet','Sweet'],['fruity','Fruity or tropical'],['hay','Hay'],['citrus','Citrus'],['earthy','Earthy'],
      ['spice','Spice'],['pine','Pine'],['floral','Floral'],['herbal','Herbal']
    ];
    const MAX_NOTES=3;
    const NOTES_LIMIT='Up to three. Press a word you picked to remove it.';
    const feedbackNotes=new Set();
    function chosenNotes(){ return SMELL_NOTES.map(([slug])=>slug).filter(slug=>feedbackNotes.has(slug)); }
    /* Saved profile ids are built as `saved-<slugified user name>-<ts>`, so
       sending them raw would transmit text the user typed — breaking the
       promise that palate data stays in the browser. Only built-in sample ids
       (public fixtures) are reported; anything user-created is reduced to the
       opaque token 'custom'. */
    function reportableId(profile){
      if(!profile||!profile.id) return 'unknown';
      return PROFILES.some(p=>p.id===profile.id) ? profile.id : 'custom';
    }
    /* Scan receipts (PARSER-HANDOFF s13, "Verified votes"): a scan's reply may
       carry { receipt, batch }, a random single-use code that lets the server
       tie one vote to the report it read. Held here for this visit, by jar id
       - never on the jar, so it is in no saved palate, export or account copy.
       A batch voted on is remembered in this browser alone, so scanning it
       again sends no second receipt. */
    const receipts=new Map();
    const VOTED_KEY='nose-voted-batches';
    function votedBatches(){ try { const v=JSON.parse(localStorage.getItem(VOTED_KEY)||'[]'); return Array.isArray(v)?v:[]; } catch { return []; } }
    function takeReceipt(){
      const held=receipts.get(feedbackJar);
      receipts.delete(feedbackJar);
      const voted=votedBatches();
      if(!held||voted.includes(held.batch)) return null;
      try { localStorage.setItem(VOTED_KEY,JSON.stringify([...voted,held.batch])); } catch {}
      return held.receipt;
    }
    let feedbackJar=null;
    /* Whether the person liked the jar, apart from whether the score was right:
       true, false, or null when not answered. Asked only of a jar they brought,
       as nobody has smelled a built-in sample, and sent only with a vote.
       PARSER-HANDOFF s13, "Liked, beside the vote". */
    let feedbackLiked=null;
    function showLiked(){ document.querySelectorAll('#feedbackLiked .note-btn').forEach(btn=>btn.setAttribute('aria-pressed',String(btn.dataset.liked===String(feedbackLiked)))); }
    function resetFeedback(score,candidate){
      feedbackJar=candidate&&candidate.id;
      feedbackContext={
        score:shownScore(score),   // the number the page shows; rounded until 2026-09-24 (PARSER-HANDOFF s13)
        band:matchBand(score)[1],
        palate:palateProfiles().map(reportableId),
        palateSize:palateProfiles().length,
        candidate:reportableId(candidate)
      };
      feedbackLiked=null;
      const liked=document.getElementById('feedbackLiked'); if(liked) liked.hidden=feedbackContext.candidate!=='custom';
      const wrap=document.getElementById('matchFeedback');
      wrap.querySelectorAll('.feedback-btn').forEach(btn=>{ btn.setAttribute('aria-pressed','false'); btn.disabled=false; });
      const ack=document.getElementById('feedbackAck'); ack.hidden=true; ack.textContent='';
      /* A new result starts with no words: they were about the last match. */
      feedbackNotes.clear();
      wrap.querySelectorAll('.note-btn').forEach(btn=>{ btn.setAttribute('aria-pressed','false'); btn.disabled=false; });
      const limit=document.getElementById('feedbackNotesLimit'); if(limit) limit.textContent='';
    }
    function sendFeedback(vote){
      if(!feedbackContext) return;
      const payload={...feedbackContext,vote,notes:chosenNotes()};
      if(feedbackContext.candidate==='custom') payload.liked=feedbackLiked;
      const receipt=takeReceipt();
      if(receipt) payload.receipt=receipt;
      try{
        const body=JSON.stringify(payload);
        if(navigator.sendBeacon){
          navigator.sendBeacon('/api/match-feedback',new Blob([body],{type:'application/json'}));
        } else {
          fetch('/api/match-feedback',{method:'POST',headers:{'Content-Type':'application/json'},body,keepalive:true}).catch(()=>{});
        }
      }catch(e){ /* never let telemetry break the UI */ }
    }
    /* test/match-feedback-test.js loads this file and votes through these,
       so it runs the page's own vote code, not copies of it. */
    window.NoseVote = Object.freeze({ SMELL_NOTES, notes:feedbackNotes, receipts, profileById, palateVector, reset:resetFeedback, send:sendFeedback });
    /* test/batch-history-test.js runs the page's own batch code through these. */
    window.NoseJars = Object.freeze({ saved:()=>state.saved, strainGroups, batchLabel, jarName, batchShift, isLiked, saveBatch, rateBatch, accountCopy, withUniqueIds, palateProfiles, palateVector, palateLabel });
    function wireFeedback(){
      const wrap=document.getElementById('matchFeedback');
      /* One toggle button per smell word, from SMELL_NOTES: native buttons,
         so Tab reaches each one and Enter or Space presses it. A fourth word
         is refused, and the note under the words says so. */
      const notes=document.getElementById('feedbackNotes');
      if(notes){
        SMELL_NOTES.forEach(([slug,label])=>{
          const btn=document.createElement('button');
          btn.type='button'; btn.className='note-btn'; btn.dataset.note=slug; btn.setAttribute('aria-pressed','false');
          const tick=document.createElement('span'); tick.className='note-tick'; tick.setAttribute('aria-hidden','true'); tick.textContent='✓';
          btn.append(tick,document.createTextNode(label));
          notes.append(btn);
        });
        notes.addEventListener('click',event=>{
          const btn=event.target.closest('.note-btn');
          if(!btn||btn.disabled) return;
          const slug=btn.dataset.note, limit=document.getElementById('feedbackNotesLimit');
          if(feedbackNotes.has(slug)){ feedbackNotes.delete(slug); btn.setAttribute('aria-pressed','false'); if(limit) limit.textContent=''; return; }
          if(feedbackNotes.size>=MAX_NOTES){ if(limit) limit.textContent=NOTES_LIMIT; return; }
          feedbackNotes.add(slug); btn.setAttribute('aria-pressed','true'); if(limit) limit.textContent='';
        });
      }
      /* Pressing the picked answer again takes it back. */
      wrap.querySelectorAll('#feedbackLiked .note-btn').forEach(btn=>{
        btn.addEventListener('click',()=>{
          const answer=btn.dataset.liked==='true';
          feedbackLiked=feedbackLiked===answer?null:answer;
          showLiked();
        });
      });
      wrap.querySelectorAll('.feedback-btn').forEach(btn=>{
        btn.addEventListener('click',()=>{
          const vote=btn.dataset.vote;
          wrap.querySelectorAll('.feedback-btn').forEach(b=>{ b.setAttribute('aria-pressed',String(b===btn)); b.disabled=true; });
          /* The words went with the vote, so they are fixed with it. */
          wrap.querySelectorAll('.note-btn').forEach(b=>{ b.disabled=true; });
          const limit=document.getElementById('feedbackNotesLimit'); if(limit) limit.textContent='';
          sendFeedback(vote);
          const ack=document.getElementById('feedbackAck');
          ack.textContent = vote==='up'
            ? 'Sent — thank you. Agreement is how we test whether shared aroma predicts shared enjoyment.'
            : 'Sent — thank you. Disagreement is the most useful signal we get; it is exactly what we are watching for.';
          ack.hidden=false;
        });
      });
    }

    /* A result across product forms says so. The score compares the shape
       of two profiles and leaves intensity out (methodology, step 2), and a
       cartridge or a concentrate is several times a flower's total: "Close
       match" between the two was shown with no note (the maths critique,
       2026-11-16). Said only when the compared jar and a palate jar each
       carry a form and the two differ. */
    const FORM_WORDS={flower:'flower',vape:'a vape',concentrate:'a concentrate'};
    function formNote(palate,candidate){
      const other=palate.map(p=>p.form).find(f=>FORM_WORDS[f]&&FORM_WORDS[candidate.form]&&f!==candidate.form);
      return other?`These are different kinds of product: ${FORM_WORDS[other]} and ${FORM_WORDS[candidate.form]}. The score compares the shape of their terpene profiles, not their intensity.`:'';
    }

    /* A difference between two family shares, in points; a rise carries its "+" (2026-11-19). */
    function signedPoints(d){ const n=Math.round(d*100); return `${n>0?'+':''}${n} pts`; }

    function updateFullResult(){
      const b=profileById(state.appCandidate);
      const palateVec=palateVector();
      /* No palate, or no jar to compare: no result is shown, and no vote can
         be sent for one that is no longer on screen. */
      const seeded=starterInUse();   // starter picks stand in for the palate, and take no vote
      if(!b||(!seeded&&!Object.keys(palateVec).length)||!Object.keys(normalize(b.terps)).length){ document.getElementById('fullResult').hidden=true; feedbackContext=null; return; }
      const a=seeded?{name:`Your picks (${pickNames(' + ')})`,terps:picksProfile(state.starter.picks)}:{name:palateLabel(),terps:palateVec};
      const score=cosine(palateVec,normalize(b.terps));
      const shown=seeded?starterScore(b):score;
      const familyA=familyShares(a.terps), familyB=familyShares(b.terps);
      const differences=FAMILY_ORDER.map(key=>[key,familyB[key]-familyA[key]]).sort((x,y)=>Math.abs(y[1])-Math.abs(x[1]));
      const shared=FAMILY_ORDER.filter(key=>familyA[key]>.10&&familyB[key]>.10).sort((x,y)=>(familyA[y]+familyB[y])-(familyA[x]+familyB[x]));
      const biggest=differences[0];
      document.getElementById('fullResult').hidden=false;
      document.getElementById('resultNames').textContent=`${a.name} compared with ${jarName(b)}`;
      document.getElementById('resultCandidateLabel').textContent=jarName(b)||'New jar';   // the name of the jar over its bars (the owner, 2026-11-19); no apostrophe here: pieceOf in match-feedback-test reads one as a quote
      document.getElementById('resultPalateLabel').textContent=document.getElementById('resultPalateHead').textContent=seeded?'Your picks':'Your palate';
      document.getElementById('resultCandidateHead').textContent=b.name||'New jar';    // and over its column in the family table
      /* the button to keep a jar met through Compare, shown while it is not saved (the owner, 2026-11-19) */
      document.getElementById('resultAddButton').hidden=!state.compared.some(jar=>jar.id===b.id);
      document.getElementById('resultAddMessage').hidden=true;
      document.getElementById('resultBadge').textContent=matchBand(shown)[0];
      document.getElementById('resultScore').textContent=shownScore(shown);
      document.getElementById('resultSummary').textContent=seeded?'Based on your picks':`${shownScore(score)}% aroma similarity`;
      document.getElementById('resultExplanation').textContent=seeded?describeStarter(b):describeMatch(a,b,score);
      const formLine=document.getElementById('resultFormNote');
      if(formLine){ const said=formNote(palateProfiles(),b); formLine.textContent=said; formLine.hidden=!said; }
      /* When the compared jar was tested. A sample jar has no report, so no
         line; any other jar without a day NOSE can read says so. */
      const found=testDate(b), isSample=PROFILES.some(p=>p.id===b.id);
      const dateLine=document.getElementById('resultDate');
      dateLine.textContent=isSample?'':found?`${found.label} ${dayText(found.age)}`:'Test date unknown for this jar';
      if(!isSample) dateLine.append(...freshTag(found));
      dateLine.hidden=isSample;
      document.getElementById('matchFeedback').hidden=seeded;
      if(seeded) feedbackContext=null; else resetFeedback(score,b);
      document.getElementById('sharedBackbone').textContent=shared.length?shared.slice(0,2).map(key=>FAMILIES[key].label).join(' + '):'No strong shared family';
      document.getElementById('biggestDifference').textContent=`${FAMILIES[biggest[0]].label} ${biggest[1]>=0?'higher':'lower'} by ${Math.round(Math.abs(biggest[1])*100)} points`;
      document.getElementById('resultConfidence').textContent=seeded?'Low — your picks, not a lab report':confidence([...palateProfiles(),b]);
      renderDesk('resultPalateBar',a.terps); renderDesk('resultCandidateBar',b.terps);
      const tbody=document.getElementById('accessibleResultRows'); tbody.replaceChildren();
      FAMILY_ORDER.forEach(key=>{ const tr=document.createElement('tr'); [FAMILIES[key].label,`${Math.round(familyA[key]*100)}%`,`${Math.round(familyB[key]*100)}%`,signedPoints(familyB[key]-familyA[key])].forEach(text=>{ const td=document.createElement('td'); td.textContent=text; tr.append(td); }); tbody.append(tr); });
    }

    function setTab(name){
      /* The selected tab is the one Tab reaches; the arrow keys move between
         them (chooseTab and the keydown handler in init). */
      each('[role="tab"]',tab=>{ const selected=tab.dataset.tab===name; tab.setAttribute('aria-selected',String(selected)); tab.tabIndex=selected?0:-1; document.getElementById(`${tab.dataset.tab}Panel`).hidden=!selected; });
      if(name!=='scan') stopQrScanner();
    }
    /* Choosing a tab, by click or by key: Scan QR starts the camera only when
       it is chosen. */
    function chooseTab(tab){
      setTab(tab.dataset.tab);
      if(tab.dataset.tab==='scan') startQrScanner().then(live=>{ if(live) previewSized().then(revealScanner); });
      else revealPanel(tab.dataset.tab);
    }
    /* On a phone the panels sit below the tab list and Saved palate, so a
       chosen tab opened off screen (the owner, 2026-11-19): its panel comes to
       just under the sticky header (css/app's scroll-margin-top). Scan QR
       goes once its camera is live (revealScanner). */
    function revealPanel(name,behavior='auto'){ if(PHONE.matches) $id(`${name}Panel`).scrollIntoView({block:'start',behavior}); }
    /* The tabs pattern: Left and Right move focus and selection to the
       neighbour and wrap, Home and End go to the first and last. */
    function tabKey(event){
      const tabs=[...document.querySelectorAll('[role="tab"]')];
      const at=tabs.indexOf(event.target.closest('[role="tab"]'));
      if(at<0) return;
      const to={ArrowRight:(at+1)%tabs.length,ArrowLeft:(at-1+tabs.length)%tabs.length,Home:0,End:tabs.length-1}[event.key];
      if(to===undefined) return;
      event.preventDefault();
      tabs[to].focus();
      if(to!==at) chooseTab(tabs[to]);
    }

    let qrScanner=null;
    let qrScannerRunning=false;
    let qrScanLocked=false;
    let selectedCameraId='';
    /* Each camera start and each QR image is one attempt. A camera that starts,
       or fails, after a newer attempt - an image chosen while the camera
       prompt was still open - says nothing: until 2026-11-14 its late "could
       not be started" replaced the newer "read" message over the card
       (PARSER-HANDOFF s13, "WebKit and Firefox in the tests"). */
    let scanAttempt=0;

    function scannerAvailable(){
      if(typeof Html5Qrcode==='undefined'){
        showMessage('scannerMessage','The QR scanner could not load. Check the connection, then reload the page, or choose a QR image.','error');
        return false;
      }
      return true;
    }

    function setScannerButtons(running){
      qrScannerRunning=running;
      const start=document.getElementById('startScannerButton');
      start.disabled=running;
      /* "Start camera" until the camera has run once, then "Restart camera":
         the matcher opens on Scan QR with the camera off (2026-11-17). */
      if(running) start.textContent='Restart camera';
      document.getElementById('stopScannerButton').disabled=!running;
    }

    async function loadCameraChoices(){
      if(!scannerAvailable()) return [];
      try {
        const cameras=await Html5Qrcode.getCameras();
        const select=document.getElementById('cameraSelect');
        select.replaceChildren();
        cameras.forEach((camera,index)=>{
          const option=document.createElement('option');
          option.value=camera.id;
          option.textContent=camera.label || `Camera ${index+1}`;
          select.append(option);
        });
        const rear=cameras.find(camera=>/back|rear|environment/i.test(camera.label));
        const preferred=selectedCameraId || rear?.id || cameras.at(-1)?.id || cameras[0]?.id || '';
        if(preferred) select.value=preferred;
        selectedCameraId=select.value;
        document.getElementById('cameraPicker').hidden=cameras.length<2;
        return cameras;
      } catch {
        document.getElementById('cameraPicker').hidden=true;
        return [];
      }
    }

    /* ---- COA reading -----------------------------------------------------
       The endpoint fetches the PDF, extracts its text and parses it. It fails
       CLOSED: anything it cannot read reliably comes back as an error with the
       parser's own reasons, never as a guess. On success the values are shown
       for confirmation rather than written straight into the palate — a wrong
       column read is only ever caught by a person looking at the paper. */
    let coaPending=null;

    function hideCoaConfirm(){
      coaPending=null;
      const card=$id('coaConfirm');
      if(card) card.hidden=true;
    }

    /* The card is written inside the Scan QR panel, and the COA link tab hides
       that panel: a pasted link said "Check the values below" over nothing.
       Before it is shown, the card moves into the tab panel that holds this
       request's message, straight after the message, so it hides with its tab.
       Already in that panel, it stays where it is. */
    function placeCoaConfirm(card,messageId){
      const message=$id(messageId);
      const panel=message&&message.closest('[role="tabpanel"]');
      if(panel&&!panel.contains(card)) message.insertAdjacentElement('afterend',card);
    }

    let coaAttempt=0, coaReading=null;
    async function fetchCoaReport(href,messageId){
      /* Only the newest read may answer: a slower earlier reply took over the
         card under the later link (2026-11-30 audit). A superseded read in
         another tab would leave "Reading the lab report..." there, so it goes. */
      const attempt=++coaAttempt, stale=()=>attempt!==coaAttempt;
      if(coaReading&&coaReading!==messageId&&$id(coaReading)) $id(coaReading).hidden=true;
      coaReading=messageId;
      /* A card still open from a read in another tab is taken by this one:
         that tab's message ("<lab> read. Check the values below...") would be
         left over nothing, so it goes with the card (2026-11-17). */
      const before=coaPending&&coaPending.messageId;
      if(before&&before!==messageId&&$id(before)) $id(before).hidden=true;
      hideCoaConfirm();
      showMessage(messageId,'Reading the lab report\u2026','neutral');
      let res,data;
      try{
        res=await fetch('/api/coa',{
          method:'POST',
          headers:{'Content-Type':'application/json'},
          body:JSON.stringify({url:href})
        });
        /* Netlify's rate limit answers a 429 whose body is not this
           function's JSON (PARSER-HANDOFF s13, "Rate limits at Netlify's
           edge"). */
        if(stale()) return;
        if(res.status===429){ showMessage(messageId,'Too many reports read from this connection in the last minute. Wait a minute, then try again.','error'); return; }
        data=await res.json();
      }catch{
        if(stale()) return;
        showMessage(messageId,'Could not reach the report reader. Check your connection, or enter the values manually.','error');
        return;
      }
      if(stale()) return;
      if(!res.ok||!data||!data.terps){
        const why=Array.isArray(data&&data.reasons)&&data.reasons.length
          ? ' '+data.reasons.join('; ')+'.'
          : '';
        showMessage(messageId,((data&&data.error)||'That report could not be read.')+why,'error');
        return;
      }
      renderCoaConfirmation(data,messageId);
    }

    /* Water activity beside the range ASTM D8197 sets for dried flower, 0.55 to
       0.65 - both edges inside - so a dry jar reads as below it rather than as a
       bare number. The value is shown as the reply carries it. Moisture gets no
       verdict: no published range for it was found, and the two measures can
       disagree (KAY-FLW-002 prints 14.97% and 0.583). "No number on this report"
       is true both of a report that prints only Pass and of one that prints
       nothing, which the parser cannot tell apart. A word joiner after the
       en dash keeps 0.55-0.65 on one line at phone width (PARSER-HANDOFF s13). */
    const NO_NUMBER='no number on this report';
    const AW_RANGE='ASTM D8197\'s 0.55–\u20600.65 range for dried flower';
    function waterActivityText(aw){
      if(aw==null) return NO_NUMBER;
      const side=aw<0.55?'below':aw>0.65?'above':'inside';
      return `${aw} — ${side} ${AW_RANGE}`;
    }
    /* Words the row already shows link to the guide on moisture, water
       activity and dates: the range phrase when a number shows, "no number on
       this report" when none. The row's text is unchanged. It opens in a new
       tab, so a card not yet added is not lost; rel="noopener" leaves the new
       page no window.opener (MDN, "rel=noopener",
       https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Attributes/rel/noopener,
       read 2026-10-14). A screen reader hears that it opens a new tab: the
       link's name is its words plus ", opens in a new tab" (WAI technique
       G201), so the row's visible text is unchanged and the name still
       begins with the words shown. PARSER-HANDOFF s13, "Two guides from the
       research". */
    const DRIER_GUIDE='/learn/why-your-jar-is-drier-than-its-report/';
    function waterActivityLink(aw){ return {text:aw==null?NO_NUMBER:AW_RANGE,href:DRIER_GUIDE}; }

    /* The days a report prints, each with how long ago it was. Shown only: age never reaches the shape or the
       score (PARSER-HANDOFF s4). harvestOn, testedOn and reportOn are ISO days
       from lib/coa-dates.js, or null. The test date always has a row (since
       2026-12-22): the day the lab finished, else the day the report is dated,
       else that it is unknown. A harvest day is a different fact, so it keeps
       its own row and never stands in for the test date. NoseBar.reportAge()
       counts the days and says which test dates are fresh; an older one shows
       its date and no label (the owner's choice, 2026-12-23). */
    const MONTHS=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    const AGE_NOTE='A report describes the jar on test day. Terpenes keep evaporating after that, so an older jar can smell quieter than its numbers.';
    const NO_TEST_DATE='unknown \u2014 NOSE could not read a test date on this report';
    function dayText(age){
      const date=`${MONTHS[age.month]} ${age.day}, ${age.year}`;
      const ago=age.days===0?'today':age.days===1?'1 day ago':age.days>1?`${age.days} days ago`:'';
      return ago?`${date} \u00b7 ${ago}`:date;
    }
    function testDate(jar){
      const tested=reportAge(jar.testedOn), dated=tested?null:reportAge(jar.reportOn);
      return tested?{label:'Tested',age:tested}:dated?{label:'Report dated',age:dated}:null;
    }
    /* The Fresh tag. Of a test date only: a report's own day can be later than its tests. */
    function freshTag(found){
      if(!found||found.label!=='Tested'||!found.age.fresh) return [];
      const tag=document.createElement('span'); tag.className='fresh-tag'; tag.textContent='Fresh';
      return [' ',tag];
    }

    function renderCoaConfirmation(data,messageId){
      const card=$id('coaConfirm');
      if(!card) return;
      coaPending={data:data,messageId:messageId};

      const known={};
      Object.keys(data.terps||{}).forEach(key=>{ if(TERPENES[key]) known[key]=data.terps[key]; });

      $id('coaConfirmLead').textContent=
        `${data.lab||'This lab'} reported this batch. Nothing is added to your palate unless you choose to.`;

      const meta=$id('coaConfirmMeta');
      meta.textContent='';
      const rows=[
        ['Strain as printed',data.strain||'not stated'],
        ['Batch',data.batch||'not stated'],
        ['Lab ID',data.labId||'not stated'],
        ['Product',data.productClass||'unknown'],
        ['Total terpenes',data.totalTerpenes!=null?`${data.totalTerpenes}% \u2014 intensity, not shape`:'not printed']
      ];
      if(data.freshnessApplies){
        rows.push(['Moisture',data.moisture!=null?`${data.moisture}%`:NO_NUMBER]);
        rows.push(['Water activity',waterActivityText(data.waterActivity),null,waterActivityLink(data.waterActivity)]);
      }
      const harvested=reportAge(data.harvestOn), found=testDate(data);
      rows.splice(rows.findIndex(([label])=>label==='Batch')+1,0,
        ...(harvested?[['Harvested',dayText(harvested)]]:[]),
        found?[found.label,dayText(found.age),AGE_NOTE,null,freshTag(found)]:['Tested',NO_TEST_DATE]);
      rows.forEach(([label,value,note,link,tag])=>{
        const dt=document.createElement('dt'); dt.textContent=label;
        const dd=document.createElement('dd');
        const at=link?value.lastIndexOf(link.text):-1;
        if(at<0) dd.textContent=value;
        else{
          const a=document.createElement('a');
          a.href=link.href; a.target='_blank'; a.rel='noopener'; a.textContent=link.text;
          a.setAttribute('aria-label',`${link.text}, opens in a new tab`);
          dd.append(...[value.slice(0,at),a,value.slice(at+link.text.length)].filter(part=>part!==''));
        }
        if(tag) dd.append(...tag);
        /* The note sits under its row, in the row's own cell, in the card's
           muted small type. Set through the style property, as the family
           panels above do: the CSP's style-src 'self' does not block it. */
        if(note){
          const line=document.createElement('span');
          line.id='coaConfirmAgeNote'; line.className='small';
          line.style.display='block'; line.style.fontWeight='400'; line.style.marginTop='2px';
          line.textContent=note;
          dd.append(line);
        }
        meta.append(dt,dd);
      });

      renderDesk('coaConfirmBar',known);   // on the desk, as the result is (2026-11-17)

      /* Several labs publish only a top ten. When the fingerprint rests on a
         partial panel the person is told, rather than left to assume. */
      const cov=$id('coaConfirmCoverage');
      if(data.coverage==null){
        cov.textContent='This report prints no total terpene figure, so how complete the fingerprint is cannot be known.';
        cov.setAttribute('data-partial','true');
      }else{
                const model=Math.round(Math.min(data.coverage,1)*100);
        const measured=data.measuredCoverage!=null
          ? Math.round(Math.min(data.measuredCoverage,1)*100) : null;
        const extra=(data.unmapped&&data.unmapped.length)
          ? ` Measured but outside the six families: ${data.unmapped.join(', ')}.`
          : '';
        /* Two different facts, previously reported as one number. How much of
           the lab's table was read is a question about this tool; how much of
           it the six families represent is a question about the model. */
        const read=(measured!=null&&measured<98)
          ? `Read ${measured}% of the terpene mass this lab printed. `
          : '';
        if(model>=95){
          cov.textContent=`${read}${model}% of it maps to the six aroma families.`+extra;
          cov.removeAttribute('data-partial');
        }else{
          cov.textContent=`${read}${model}% of it maps to the six aroma families, so the shape rests on a partial panel and is not directly comparable with a full one.`+extra;
          cov.setAttribute('data-partial','true');
        }

      }

      /* Warnings are not refusals; the values stand. Printed in the same
         register as the coverage note so the person can check the jar against
         the report before trusting the fingerprint. Published verbatim — the
         parser writes them as plain English for exactly this. */
      let warn=$id('coaConfirmWarnings');
      if(!warn){
        warn=document.createElement('p');
        warn.id='coaConfirmWarnings';
        warn.className=cov.className;
        cov.insertAdjacentElement('afterend',warn);
      }
      if(data.warnings&&data.warnings.length){
        warn.textContent=data.warnings.join(' ');
        warn.setAttribute('data-warning','true');
        warn.hidden=false;
      }else{
        warn.textContent='';
        warn.removeAttribute('data-warning');
        warn.hidden=true;
      }

      /* A report the parser has not met before - an unknown lab, heading,
         unit or verdict word (PARSER-HANDOFF s7, novelty). Like a warning, the
         values stand; the person is asked to check the ones that shape the
         fingerprint most, which are the first rows below. One fixed sentence,
         published verbatim: the parser's notes are for the archive, never
         shown here. Neutral, like the coverage note. */
      let novel=$id('coaConfirmNovelty');
      if(!novel){
        novel=document.createElement('p');
        novel.id='coaConfirmNovelty';
        novel.className=cov.className;
        warn.insertAdjacentElement('afterend',novel);
      }
      if(data.usable===true&&Array.isArray(data.novelty)&&data.novelty.length){
        novel.textContent='NOSE hasn\'t seen this lab\'s layout before — check the top three against the report.';
        novel.hidden=false;
      }else{
        novel.textContent='';
        novel.hidden=true;
      }

      $id('coaConfirmName').value=data.strain||'';

      const holder=$id('coaConfirmRows');
      holder.textContent='';
      Object.keys(known).sort((a,b)=>known[b]-known[a]).forEach(key=>{
        const row=document.createElement('div');
        row.className='coa-row';
        const id='coaTerp-'+key;
        const label=document.createElement('label');
        label.htmlFor=id; label.textContent=TERPENES[key].name;
        const input=document.createElement('input');
        input.type='number'; input.step='0.001'; input.min='0';
        input.id=id; input.value=String(known[key]);
        input.setAttribute('data-key',key);
        row.append(label,input);
        holder.append(row);
      });

      placeCoaConfirm(card,messageId);
      card.hidden=false;
      showMessage(messageId,`${data.lab||'Report'} read. Check the values below, then compare or add the jar.`,'success');
      card.scrollIntoView({block:'nearest'});
      $id('coaConfirmName').focus();
    }

    function commitCoaProfile(how){
      if(!coaPending) return;
      const messageId=coaPending.messageId;
      const name=$id('coaConfirmName').value.trim();
      if(!name){ showMessage(messageId,'Give the jar a name first.','error'); return; }

      const terps={};
      $id('coaConfirmRows').querySelectorAll('input[data-key]').forEach(input=>{
        const value=Number(input.value);
        if(Number.isFinite(value)&&value>0) terps[input.getAttribute('data-key')]=value;
      });
      if(!Object.keys(terps).length){
        showMessage(messageId,'Every value is zero or blank, so there is no profile to compare.','error');
        return;
      }

      /* Same shape and same save path as a manually entered jar, so a scanned
         profile behaves identically everywhere downstream. */
      const profile={id:`saved-${slugify(name)}-${Date.now()}`,name,
        subtitle:`${Object.keys(terps).length} measured compounds`,terps};
      /* The report's product form, kept with the jar in this browser (since
         2026-11-16) so a result across forms can say so (formNote). Only the
         three inhalable forms the parser names; a sample jar, a jar entered
         by hand and a jar saved before then have none. accountCopy()
         leaves it out, so it never reaches the account. */
      const form=coaPending.data&&coaPending.data.productClass;
      if(FORM_WORDS[form]) profile.form=form;
      /* What makes this jar this batch: the report it came from, under the
         reply's own names. Beside terps, never in it. The harvest day is not
         kept: it is not a test date. */
      const report=coaPending.data||{};
      ['lab','labId','batch'].forEach(key=>{ if(printed(report[key])) profile[key]=printed(report[key]); });
      ['testedOn','reportOn'].forEach(key=>{ if(isoDay(report[key])) profile[key]=report[key]; });
      if(typeof report.source==='string'&&checkCoaUrl(report.source).ok) profile.source=report.source;
      /* The receipt goes with the jar only while its values are the report's:
         after an edit the score is no longer about that report. Only a compared
         jar can be voted on; a saved one is part of the palate. */
      const held=coaPending.data&&coaPending.data.voteReceipt, reported=coaPending.data.terps;
      if(how==='compare'&&held&&typeof held.receipt==='string'&&typeof held.batch==='string'
        &&[...$id('coaConfirmRows').querySelectorAll('input[data-key]')].every(input=>Number(input.value)===reported[input.getAttribute('data-key')]))
        receipts.set(profile.id,{receipt:held.receipt,batch:held.batch});
      hideCoaConfirm();
      useJar(profile,how,messageId);
    }

    /* The two buttons under a checked report and under Manual (the owner,
       2026-11-19): "Compare with my palate" makes the jar the new jar, for this
       visit only; "Add to my palate" saves it to Saved palate, which is the palate. */
    function useJar(profile,how,messageId){
      if(how==='compare'){
        state.compared=[profile]; state.appCandidate=profile.id;
        renderSampleButtons(); updateFullResult();
        showMessage(messageId,`${profile.name} is the new jar, compared with your ${starterInUse()?'picks':'palate'} below.`,'success');
        /* The card closing shortens the page, which left the view near the
           footer: go to the result, its heading focused for a screen reader. */
        $id('resultTitle').focus({preventScroll:true});
        $id('fullResult').scrollIntoView({block:'start'});
        return;
      }
      const done=saveBatch(profile);
      updateSavedSummary(); renderSampleButtons(); updateFullResult();
      showMessage(messageId,done.text,done.saved?'success':'neutral');
      $id(messageId).scrollIntoView({block:'nearest'});
    }

    /* "Add to my palate" under a result, after Compare (the owner, 2026-11-19):
       the compared jar joins Saved palate. The comparison stays on screen as it
       was made, and the next one counts the jar in the palate; until then the
       jar compared is the default sample, not this jar against a palate that
       now holds it. Focus goes to the message that replaces the button. */
    function addComparedJar(){
      const jar=state.compared[0]; if(!jar) return;
      const done=saveBatch(jar);
      state.compared=[]; state.appCandidate='cold-creek';
      updateSavedSummary(); renderSampleButtons();
      $id('resultAddButton').hidden=true;
      showMessage('resultAddMessage',done.text,done.saved?'success':'neutral');
      $id('resultAddMessage').focus({preventScroll:true});
    }

    (function bindCoaConfirm(){
      const compare=$id('coaConfirmCompare'), accept=$id('coaConfirmAccept'), cancel=$id('coaConfirmCancel');
      if(compare) compare.onclick=()=>commitCoaProfile('compare');
      if(accept) accept.onclick=()=>commitCoaProfile('add');
      if(cancel) cancel.onclick=function(){
        const id=coaPending&&coaPending.messageId;
        hideCoaConfirm();
        if(id){ showMessage(id,'Discarded. Nothing was added to your palate.','neutral'); $id(id).scrollIntoView({block:'nearest'}); }
      };
    })();

    function handleQrResult(decodedText){
      if(qrScanLocked) return;
      const value=String(decodedText||'').trim();
      if(!value) return;
      qrScanLocked=true;
      try {
        const url=new URL(value);
        const check=checkCoaUrl(url.href);
        if(!check.ok) throw new Error('not-allowed');
        const target=$id('coaUrl'); if(target) target.value=url.href;
        if(navigator.vibrate) navigator.vibrate(120);
        /* Stop the camera first: the fetch and the confirmation card want the
           screen, and a live preview behind them is just noise. */
        stopQrScanner().finally(()=>{ fetchCoaReport(url.href,'scannerMessage'); });
      } catch {
        qrScanLocked=false;
        showMessage('scannerMessage','That QR code was read, but it does not contain a secure HTTPS COA link. Keep the code centered or choose a different image.','error');
      }
    }

    async function improveCameraFocus(){
      try {
        const video=document.querySelector('#qrReader video');
        const track=video?.srcObject?.getVideoTracks?.()[0];
        const caps=track?.getCapabilities?.();
        const advanced=[];
        if(caps?.focusMode?.includes?.('continuous')) advanced.push({focusMode:'continuous'});
        if(caps?.zoom && caps.zoom.min<=1.5 && caps.zoom.max>=1.5) advanced.push({zoom:1.5});
        if(advanced.length) await track.applyConstraints({advanced});
      } catch {}
    }

    /* Resolves true once the camera is live (or already was), false if it
       could not start — the Scan QR tab uses this to decide whether to scroll. */
    /* The library's start, remembered until it settles. Stopping while it is
       still starting removed the video mid-play(): Chromium threw "The play()
       request was interrupted", and the camera would not start again on
       coming back to Scan QR (2026-11-17). stopQrScanner waits for it. */
    let qrStarting=Promise.resolve();
    function libStart(camera,config){
      const started=qrScanner.start(camera,config,handleQrResult,()=>{});
      /* the library's promise settles before its video's play() does: a
         start is over once the video plays (or two seconds have passed) */
      const playing=()=>new Promise(resolve=>{
        const video=document.querySelector('#qrReader video');
        if(!video||(!video.paused&&video.readyState>=3)) return resolve();   // paused turns false as soon as play() is asked
        video.addEventListener('playing',resolve,{once:true}); setTimeout(resolve,2000);
      });
      qrStarting=started.then(playing,()=>{});
      return started.then(()=>{ fillPreview(); return true; });
    }

    const PHONE=matchMedia('(max-width:720px)');
    /* iOS Safari draws a live camera fitted whole (contain) inside a square
       as wide as the video, whatever object-fit, height or a transform say:
       the owner's iPhone drew a 480x640 picture 265x354 in a 354px-wide video
       every time - in a 4:3, a portrait and a square box, scaled or not
       (measured with a temporary readout, 2026-11-17). So on a phone the
       video is made a square wide enough that the picture fitted in it
       covers the box, centred; the box clips the rest. Every browser is
       asked for contain (css/world), so all draw the same.
       The scanner sizes the canvas it decodes from the video's size when the
       video starts playing; loadedmetadata comes before that, so the square
       is set first and the whole frame is read (squashed to the square, which
       read as fast as unsquashed at 390 and 1280 wide in Chromium). Resizing
       the video after it plays would leave the scanner reading part of it. */
    function fillPreview(){
      const reader=$id('qrReader'), video=reader&&reader.querySelector('video');
      if(!video) return;
      if(!video.dataset.fill){ video.dataset.fill='1'; video.addEventListener('loadedmetadata',fillPreview); video.addEventListener('resize',fillPreview); }
      const bw=reader.clientWidth, bh=reader.clientHeight, vw=video.videoWidth, vh=video.videoHeight;
      const props=['width','height','left','top','right','bottom','max-width','transform'];
      if(!PHONE.matches||!bw||!bh||!vw||!vh){ props.forEach(x=>video.style.removeProperty(x)); return; }
      const long=Math.max(vw,vh);
      const side=Math.ceil(Math.max(bw*long/vw,bh*long/vh));   // the square whose fitted picture covers the box
      const set=(k,v)=>video.style.setProperty(k,v,'important');
      set('width',`${side}px`); set('height',`${side}px`); set('max-width','none');
      set('left',`${Math.round((bw-side)/2)}px`); set('top',`${Math.round((bh-side)/2)}px`);
      set('right','auto'); set('bottom','auto'); video.style.removeProperty('transform');
    }
    window.addEventListener('resize',()=>fillPreview());

    async function startQrScanner(cameraId=''){
      if(!scannerAvailable()) return false;
      if(qrScannerRunning) return true;
      if(!navigator.mediaDevices?.getUserMedia){
        showMessage('scannerMessage','This browser does not provide camera access. Choose a QR image or paste the link manually.','error');
        return false;
      }
      qrScanLocked=false;
      const attempt=++scanAttempt;
      const superseded=()=>attempt!==scanAttempt;
      showMessage('scannerMessage','Starting the rear camera…','neutral');
      try {
        qrScanner ||= new Html5Qrcode('qrReader', {formatsToSupport:[Html5QrcodeSupportedFormats.QR_CODE],verbose:false});
        const cameras=await loadCameraChoices();
        if(superseded()){ setScannerButtons(false); return false; }   // left before the camera was asked for
        const rear=cameras.find(camera=>/back|rear|environment/i.test(camera.label));
        const chosen=cameraId || selectedCameraId || rear?.id || '';
        const cameraConfig=chosen ? {deviceId:{exact:chosen}} : {facingMode:{ideal:'environment'}};
        const config={
          fps:15,
          
          aspectRatio:1.333333,
          disableFlip:false,
          experimentalFeatures:{useBarCodeDetectorIfSupported:true}
        };
        await libStart(cameraConfig,config);
        if(superseded()){ await stopQrScanner(); return false; }
        selectedCameraId=chosen || document.getElementById('cameraSelect').value;
        setScannerButtons(true);
        showMessage('scannerMessage','Camera active. Hold the QR code steady inside the square.','success');
        setTimeout(improveCameraFocus,500);
        return true;
      } catch(error){
        if(superseded()){ setScannerButtons(false); return false; }   // stopped while starting: no retry
        // Some iPhones reject an exact device id before labels are available. Retry by facing mode.
        try {
          qrScanner ||= new Html5Qrcode('qrReader', {formatsToSupport:[Html5QrcodeSupportedFormats.QR_CODE],verbose:false});
          const config={fps:15,aspectRatio:1.333333,disableFlip:false,experimentalFeatures:{useBarCodeDetectorIfSupported:true}};
          await libStart({facingMode:'environment'},config);
          if(superseded()){ await stopQrScanner(); return false; }
          setScannerButtons(true);
          await loadCameraChoices();
          showMessage('scannerMessage','Camera active. Hold the QR code steady inside the square.','success');
          setTimeout(improveCameraFocus,500);
          return true;
        } catch {}
        setScannerButtons(false);
        if(superseded()) return false;
        const denied=error?.name==='NotAllowedError' || /permission|denied/i.test(String(error));
        showMessage('scannerMessage',denied?'Camera permission was denied. Allow camera access for this site in your browser\'s settings, then try again.':'The rear camera could not be started. Choose a QR image or paste the link manually.','error');
        return false;
      }
    }

    /* On phones the scanner sits below the tab list and saved palate, so a
       camera started from the Scan QR tab would go live off screen. Land with
       the panel heading just under the sticky header; if that would cut off
       the bottom of the preview (short screens), line up the preview itself.
       Leaves the page alone when the preview is already fully in view. */
    function revealScanner(){
      const panel=$id('scanPanel'), reader=$id('qrReader'), header=document.querySelector('.site-header');
      if(!panel||!reader||panel.hidden) return;
      const headerBottom=header?Math.max(0,header.getBoundingClientRect().bottom):0;
      const view=reader.getBoundingClientRect();
      if(view.top>=headerBottom&&view.bottom<=window.innerHeight) return;
      const top=headerBottom+12;
      const panelTop=panel.getBoundingClientRect().top;
      const anchor=(view.bottom-panelTop+top<=window.innerHeight)?panelTop:view.top;
      window.scrollTo({top:window.scrollY+anchor-top,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});
    }

    /* On wide screens the preview takes its height from the video, which is
       unknown until the stream's metadata arrives — measure after that (capped
       at a second so a slow camera never leaves the page waiting). */
    function previewSized(){
      const video=document.querySelector('#qrReader video');
      if(!video||video.readyState>=1) return Promise.resolve();
      return new Promise(resolve=>{ video.addEventListener('loadedmetadata',resolve,{once:true}); setTimeout(resolve,1000); });
    }

    async function stopQrScanner(){
      if(!qrScanner) return;
      scanAttempt++;   // a start still in progress sees it was superseded
      await qrStarting;
      if(!qrScanner) return;   // another stop, meanwhile, let the scanner go
      /* the library's own state: a start that has just finished may not have
         set qrScannerRunning yet (Html5QrcodeScannerState.SCANNING is 2) */
      if(qrScannerRunning || qrScanner.getState?.()===2){
        try { await qrScanner.stop(); }
        catch {
          /* a failed stop leaves the library sure it is still scanning, and
             it then refuses every start: let the camera go and begin again
             with a new scanner */
          document.querySelectorAll('#qrReader video').forEach(video=>{ video.srcObject?.getTracks?.().forEach(track=>track.stop()); });
          $id('qrReader').replaceChildren();
          qrScanner=null;
          setScannerButtons(false);
          return;
        }
      }
      try { await qrScanner?.clear(); } catch {}
      setScannerButtons(false);
    }

    async function switchCamera(cameraId){
      selectedCameraId=cameraId;
      if(!qrScannerRunning) return;
      await stopQrScanner();
      await startQrScanner(cameraId);
    }

    async function scanQrImage(file){
      if(!file || !scannerAvailable()) return;
      const allowed=['image/jpeg','image/png','image/webp'];
      if(!allowed.includes(file.type) || file.size>10*1024*1024){
        showMessage('scannerMessage','Choose a JPG, PNG, or WebP image under 10 MB.','error');
        return;
      }
      qrScanLocked=false;
      ++scanAttempt;
      await stopQrScanner();
      try {
        qrScanner ||= new Html5Qrcode('qrReader', {formatsToSupport:[Html5QrcodeSupportedFormats.QR_CODE],verbose:false});
        const decoded=await qrScanner.scanFile(file,true);
        handleQrResult(decoded);
      } catch {
        showMessage('scannerMessage','No readable QR code was found. Try a sharper photo with the complete code visible.','error');
      } finally {
        if(!qrScannerRunning){ try { await qrScanner.clear(); } catch {} }
      }
    }

    function addManualRow(selected='limonene',value='',unit='%'){
      const tbody=document.getElementById('manualRows');
      const tr=document.createElement('tr');
      const terpTd=document.createElement('td'); const terpSelect=document.createElement('select'); terpSelect.className='manual-terpene'; terpSelect.setAttribute('aria-label','Terpene');
      Object.entries(TERPENES).forEach(([key,terpene])=>{ const option=document.createElement('option'); option.value=key; option.textContent=terpene.name; option.selected=key===selected; terpSelect.append(option); });
      terpTd.append(terpSelect);
      const valueTd=document.createElement('td'); const valueInput=document.createElement('input'); valueInput.className='manual-value'; valueInput.type='number'; valueInput.min='0'; valueInput.step='0.001'; valueInput.inputMode='decimal'; valueInput.value=value; valueInput.setAttribute('aria-label','Terpene value'); valueTd.append(valueInput);
      const unitTd=document.createElement('td'); const unitSelect=document.createElement('select'); unitSelect.className='manual-unit'; unitSelect.setAttribute('aria-label','Unit'); ['%','mg/g'].forEach(item=>{ const option=document.createElement('option'); option.value=item; option.textContent=item; option.selected=item===unit; unitSelect.append(option); }); unitTd.append(unitSelect);
      const removeTd=document.createElement('td'); const remove=document.createElement('button'); remove.type='button'; remove.className='icon-button remove-row'; remove.setAttribute('aria-label',`Remove ${TERPENES[selected].name}`); remove.textContent='×'; removeTd.append(remove);
      /* The label follows the row's compound when it is changed. */
      terpSelect.addEventListener('change',()=>{ remove.setAttribute('aria-label',`Remove ${TERPENES[terpSelect.value].name}`); });
      tr.append(terpTd,valueTd,unitTd,removeTd); tbody.append(tr);
    }

    function showMessage(id,text,type='neutral'){
      const node=document.getElementById(id); node.hidden=false; node.textContent=text; node.className=`inline-message ${type==='error'?'error-message':type==='success'?'success-message':''}`;
    }

    function useManualJar(how){
      const name=document.getElementById('manualName').value.trim();
      const rows=[...document.querySelectorAll('#manualRows tr')];
      const terps={}; const seen=new Set();
      for(const row of rows){
        const key=row.querySelector('.manual-terpene').value;
        const value=Number(row.querySelector('.manual-value').value);
        const unit=row.querySelector('.manual-unit').value;
        if(seen.has(key)){ showMessage('manualMessage',`Duplicate compound: ${TERPENES[key].name}. Remove or combine the duplicate row.`,'error'); return; }
        seen.add(key);
        if(value>0) terps[key]=unit==='mg/g'?value/10:value;
      }
      if(!name){ showMessage('manualMessage','Give the jar a name first.','error'); return; }
      if(!Object.keys(terps).length){ showMessage('manualMessage','Enter at least one terpene value greater than zero.','error'); return; }
      const jar={id:`saved-${slugify(name)}-${Date.now()}`,name,subtitle:`${Object.keys(terps).length} measured compounds`,terps};
      /* Optional: which batch it is, for a strain saved more than once. */
      const batch=printed($id('manualBatch').value), testedOn=isoDay($id('manualTested').value);
      if(batch) jar.batch=batch;
      if(testedOn) jar.testedOn=testedOn;
      useJar(jar,how,'manualMessage');
    }

    function loadSaved(){ try { const parsed=JSON.parse(localStorage.getItem('nose-palate-v1')||'[]'); return Array.isArray(parsed)?parsed.filter(item=>item&&item.name&&item.terps):[]; } catch { return []; } }
    function persistSaved(){ try { localStorage.setItem('nose-palate-v1',JSON.stringify(state.saved)); return true; } catch { return false; } }
    function updateSavedSummary(){
      const node=document.getElementById('savedPalateSummary');
      const total=state.saved.length, strains=strainGroups().length, down=state.saved.filter(jar=>!isLiked(jar)).length;
      if(node) node.textContent=!total?'Nothing saved yet.'
        :`${total} ${total===1?'batch':'batches'} of ${strains} ${strains===1?'strain':'strains'} saved in this browser.`
          +(down===total?` None has a thumbs up, so ${state.starter.picks.length?'your aroma picks stand':'a sample stands'} in for your palate.`:down?` ${down} with a thumbs down ${down===1?'is':'are'} left out of your palate.`:'');
      const exportBtn=document.getElementById('exportButton'); if(exportBtn) exportBtn.disabled=!state.saved.length;
      const clearBtn=document.getElementById('clearButton'); if(clearBtn) clearBtn.disabled=!state.saved.length;
      const backupBtn=document.getElementById('palateBackupButton'); if(backupBtn) backupBtn.disabled=!state.saved.length;
      renderSavedList();
    }

    /* Built with createElement and textContent throughout. Jar names are free
       text the user typed; innerHTML here would be a self-XSS waiting to
       happen, and these names are exactly the field this project has already
       had one incident over. */
    function savedNode(tag,className,text){ const node=document.createElement(tag); node.className=className; if(text!==undefined) node.textContent=text; return node; }
    /* One batch: its name, what its report says, its thumbs and Remove. In a
       strain with several, also its bar and how it differs from the one above. */
    function savedBatch(jar,above,grouped){
      const li=savedNode('li','saved-item'), full=jarName(jar);
      const label=batchLabel(jar);
      li.append(savedNode('span','saved-item-name',grouped?label.charAt(0).toUpperCase()+label.slice(1):jar.name));

      const button=savedNode('button','saved-item-remove','Remove');
      button.type='button';
      button.setAttribute('aria-label','Remove '+full+' from saved jars');
      button.addEventListener('click',()=>removeSavedProfile(jar.id));
      li.append(button);

      const dated=testDate(jar);
      const facts=[!grouped&&printed(jar.batch)?label:'',dated?`${dated.label} ${dayText(dated.age)}`:'',printed(jar.lab),FORM_WORDS[jar.form]?jar.form:''].filter(Boolean);
      const link=typeof jar.source==='string'?checkCoaUrl(jar.source):{ok:false};   // an imported file can hold anything
      if(facts.length||link.ok){
        const meta=savedNode('p','saved-item-meta',facts.join(' \u00b7 '));
        if(link.ok){
          const a=savedNode('a','','Lab report');
          a.href=link.url.href; a.target='_blank'; a.rel='noopener noreferrer';
          a.setAttribute('aria-label',`Lab report for ${full}, opens in a new tab`);
          if(facts.length) meta.append(' \u00b7 ');
          meta.append(a);
        }
        li.append(meta);
      }
      if(grouped){
        const bar=savedNode('div','saved-item-bar'); renderBar(bar,jar.terps); li.append(bar);
        if(above) li.append(savedNode('p','saved-item-meta',`Compared with the batch above: ${batchShift(above,jar)}.`));
      }
      const thumbs=savedNode('div','saved-thumbs');
      thumbs.setAttribute('role','group'); thumbs.setAttribute('aria-label',`Did you like the aroma of ${full}?`);
      [[true,'\ud83d\udc4d','Liked'],[false,'\ud83d\udc4e','Not for me']].forEach(([liked,icon,word])=>{
        const thumb=savedNode('button','saved-thumb'); thumb.type='button';
        thumb.dataset.jar=jar.id; thumb.dataset.liked=String(liked);
        thumb.setAttribute('aria-pressed',String(isLiked(jar)===liked));
        const mark=savedNode('span','',icon); mark.setAttribute('aria-hidden','true');
        thumb.append(mark,' '+word);
        thumb.addEventListener('click',()=>rateBatch(jar.id,liked));
        thumbs.append(thumb);
      });
      li.append(thumbs);
      return li;
    }
    function renderSavedList(){
      const list=document.getElementById('savedPalateList');
      if(!list) return;
      const open=new Set([...list.querySelectorAll('details[open]')].map(d=>d.dataset.strain));
      list.replaceChildren(...strainGroups().map(group=>{
        if(group.batches.length===1) return savedBatch(group.batches[0],null,false);
        const li=savedNode('li','saved-strain'), details=document.createElement('details');
        details.dataset.strain=group.key; details.open=open.has(group.key);
        const summary=document.createElement('summary');
        summary.append(savedNode('span','saved-strain-name',group.name),
          savedNode('span','saved-strain-count',`${group.batches.length} batches, ${group.batches.filter(isLiked).length} liked`));
        const batches=savedNode('ul','saved-batches');
        batches.append(...group.batches.map((jar,i)=>savedBatch(jar,group.batches[i-1],true)));
        details.append(summary,batches);
        /* Two labs, or a jar with no lab named: said once, under the strain. */
        const labs=new Set(group.batches.map(jar=>printed(jar.lab)));
        if(labs.size>1||labs.has('')) details.append(savedNode('p','saved-item-meta','Labs do not all test for the same compounds, so part of a difference can come from the lab rather than the jar.'));
        li.append(details);
        return li;
      }));
    }

    /* A thumb changes this browser's list and the palate, and is sent nowhere:
       the vote under a result, about the score, is another thing. */
    function rateBatch(id,liked){
      const jar=state.saved.find(p=>p.id===id);
      if(!jar||isLiked(jar)===liked) return;
      jar.liked=liked;
      persistSaved();
      updateSavedSummary();
      dropMissingJars();
      /* The list was drawn again: the focus goes back to the thumb pressed. */
      const thumb=[...document.querySelectorAll('.saved-thumb')].find(b=>b.dataset.jar===id&&b.dataset.liked===String(liked));
      if(thumb) thumb.focus({preventScroll:true});
    }

    function removeSavedProfile(id){
      const index=state.saved.findIndex(p=>p.id===id);
      if(index<0) return;
      const name=jarName(state.saved[index]);
      if(!confirm('Remove "'+name+'" from your saved jars? This only affects this browser.')) return;
      state.saved.splice(index,1);
      persistSaved();
      updateSavedSummary();
      /* A removed jar must not linger in the palate or the result. */
      dropMissingJars();
    }
    /* Backup and restore are deliberately manual. The server holds whatever
       was last pushed; this device stays authoritative until the user says
       otherwise. Restore is destructive and says so before it runs. */
    function palateMessage(text){
      const node=document.getElementById('palateSyncMessage');
      if(!node) return;
      node.textContent=text;
      node.hidden=!text;
    }

    function backupPalate(){
      if(!state.saved.length){ palateMessage('Nothing saved to back up yet.'); return; }
      const button=document.getElementById('palateBackupButton');
      if(button) button.disabled=true;
      palateMessage('Saving\u2026');
      fetch('/.netlify/functions/palate-sync',{
        method:'PUT',
        headers:{'content-type':'application/json'},
        credentials:'same-origin',
        body:JSON.stringify({version:1,profiles:state.saved.map(accountCopy)})
      }).then(res=>res.json().catch(()=>({})).then(data=>({ok:res.ok,status:res.status,data})))
        .then(res=>{
          if(button) button.disabled=false;
          if(res.status===401){ palateMessage('Sign in first \u2014 see the Account page.'); return; }
          if(!res.ok){ palateMessage((res.data&&res.data.message)||'Could not save. Try again.'); return; }
          palateMessage(res.data.count+' jar'+(res.data.count===1?'':'s')+' saved to your account.');
        })
        .catch(()=>{ if(button) button.disabled=false; palateMessage('Network problem. Try again.'); });
    }

    function restorePalate(){
      palateMessage('Loading\u2026');
      fetch('/.netlify/functions/palate-sync',{credentials:'same-origin'})
        .then(res=>res.json().catch(()=>({})).then(data=>({ok:res.ok,status:res.status,data})))
        .then(res=>{
          if(res.status===401){ palateMessage('Sign in first \u2014 see the Account page.'); return; }
          if(!res.ok){ palateMessage('Could not load. Try again.'); return; }
          const profiles=(res.data&&res.data.profiles)||[];
          if(!profiles.length){ palateMessage('Nothing is saved to your account yet.'); return; }
          if(!confirm('Replace the '+state.saved.length+' jar'+(state.saved.length===1?'':'s')+' in this browser with '+profiles.length+' from your account? What is here now will be lost.')){
            palateMessage('');
            return;
          }
          state.saved=withUniqueIds(profiles);
          persistSaved();
          updateSavedSummary();
          dropMissingJars();
          palateMessage('Loaded '+state.saved.length+' jar'+(state.saved.length===1?'':'s')+' from your account.');
        })
        .catch(()=>palateMessage('Network problem. Try again.'));
    }

    /* Jars that arrive without a usable id (a hand-made file, or an account copy
       that stored null) get `saved-<slug>-<ts>` plus a counter, so every id in
       the list is unique. The first jar with a good string id keeps it; a repeat
       or a non-string id counts as missing. Same prefix as a jar saved here, which
       reportableId() relies on. */
    function withUniqueIds(profiles){
      const list=profiles.filter(item=>item&&item.name&&item.terps);
      const used=new Set(), keep=list.map(item=>{ const ok=typeof item.id==='string'&&item.id&&!used.has(item.id); if(ok) used.add(item.id); return ok; });
      const stamp=Date.now();
      return list.map((item,i)=>{
        if(keep[i]) return item;
        const base=`saved-${slugify(item.name)}-${stamp}`; let id=base;
        for(let n=2;used.has(id);n++) id=`${base}-${n}`;
        used.add(id);
        return {...item,id};
      });
    }

    function exportSaved(){ const blob=new Blob([JSON.stringify({version:1,profiles:state.saved},null,2)],{type:'application/json'}); const url=URL.createObjectURL(blob); const a=document.createElement('a'); a.href=url; a.download='nose-palate.json'; a.click(); URL.revokeObjectURL(url); }
    function importSaved(file){ const reader=new FileReader(); reader.onload=()=>{ try { const data=JSON.parse(String(reader.result)); const profiles=Array.isArray(data)?data:data.profiles; if(!Array.isArray(profiles)) throw new Error('Invalid format'); const incoming=withUniqueIds(profiles); if(state.saved.length&&!confirm('Replace the '+state.saved.length+' jar'+(state.saved.length===1?'':'s')+' in this browser with '+incoming.length+' from this file? What is here now will be lost.')) return; state.saved=incoming; const persisted=persistSaved(); updateSavedSummary(); dropMissingJars(); palateMessage(`Imported ${state.saved.length} profiles${persisted?' into this browser':' for this session'}.`); } catch { alert('That file is not a valid NOSE palate export.'); } }; reader.readAsText(file); }

    /* The same check is reused by the QR scanner. */
    function checkCoaUrl(value){
      let url; try{ url=new URL(String(value).trim()); }catch{ return {ok:false,message:'Enter a complete HTTPS report URL.'}; }
      if(url.protocol!=='https:') return {ok:false,message:'Secure HTTPS links only.'};
      if(url.username||url.password) return {ok:false,message:'Links containing credentials are not accepted.'};
      /* The hostname allowlist is gone deliberately. COAs reach people through
         the shop that sold the jar, not the issuing lab — both real reports this
         was tested against were served from a retailer's bucket. A hostname list
         rejected exactly the files people actually hold.
         The guard moved to the server (/api/coa), which blocks
         private address ranges, caps size and time, verifies PDF magic bytes, and
         then trusts the CONTENT: the terpene values it reads must add up to the
         total the report printed itself. A lab the parser knows is recorded, not
         required. That is a stronger test than a domain name, which anyone can
         borrow, though it shows the report was read consistently, not that it
         is genuine. */
      const host=url.hostname.toLowerCase();
      return {ok:true,url,message:`${host} looks like a valid secure link.`};
    }
    function validateUrl(){
      const r=checkCoaUrl(document.getElementById('coaUrl').value);
      if(!r.ok){ showMessage('urlMessage',r.message,'error'); hideCoaConfirm(); return; }
      fetchCoaReport(r.url.href,'urlMessage');
    }

    /* Routing after the Tier-2 split.
       Every destination is now a real URL:
         /            -> index.html   (data-page="home")
         /app         -> app.html     (data-page="app")
         /aromas|learn|methodology|about  -> static pages
       Each shell contains exactly ONE data-page block, so routing is mostly
       "reveal what this document owns". Legacy #/hash links are forwarded to
       the canonical URL so old bookmarks and inbound links keep working. */
    const STATIC_ROUTES={methodology:'/methodology/',learn:'/learn/',about:'/about/',aromas:'/aromas/',home:'/',app:'/app'};

    function route(){
      const owned=[...document.querySelectorAll('[data-page]')].map(n=>n.dataset.page);
      if(!owned.length) return;
      const raw=(location.hash||'').replace(/^#\/?/,'');
      const requested=raw.split('?')[0];

      /* A hash that names a page this document does not own is a legacy link:
         send it to the canonical URL instead of rendering nothing. */
      if(requested && !owned.includes(requested)){
        const target=STATIC_ROUTES[requested];
        if(target){ location.replace(target); return; }
      }

      const next = owned.includes(requested) ? requested : owned[0];
      each('[data-page]',node=>{ node.hidden = node.dataset.page!==next; });

      /* aria-current is path-based now that nav links are real URLs. */
      const here=location.pathname.replace(/index\.html$/,'').replace(/\/$/,'')||'/';
      each('.nav-links a',link=>{
        const href=(link.getAttribute('href')||'').replace(/\/$/,'')||'/';
        if(href===here) link.setAttribute('aria-current','page'); else link.removeAttribute('aria-current');
      });

      /* A hash naming an element on this page (#how-it-works) is an anchor,
         not a route: the browser already scrolled there (2026-11-30 audit). */
      const anchor=requested&&!owned.includes(requested)&&document.getElementById(requested);
      if(!anchor) window.scrollTo({top:0,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});
      if(!anchor){ const mc=$id('main-content'); if(mc) mc.focus({preventScroll:true}); }
      if(next==='app') step('result',updateFullResult); else step('scanner stop',stopQrScanner);
    }

    /* The phone menu (open, close, Escape, Tab, closing on a route change) is
       js/menu, on every page with the header, since 2026-11-19. */

    function init(){
      /* Each shell renders only the markup it owns, so every phase is
         conditional on its anchor element and isolated by step(). */
      if($id('heroPalate')) step('hero',()=>{ populateSelect('heroPalate',state.heroPalate); populateSelect('heroCandidate',state.heroCandidate); updateHero(); });
      if($id('homeFamilyCards')||$id('allFamilyCards')||$id('familyDetails')) step('families',renderFamilies);
      if($id('starterBlock')) step('starter picks',()=>{ wireStarter(); showClosestSample(); });
      if($id('palateSamples')) step('samples',renderSampleButtons);
      if($id('savedPalateSummary')) step('saved summary',updateSavedSummary);
      if($id('manualRows')) step('manual rows',()=>{ addManualRow('limonene'); addManualRow('myrcene'); addManualRow('caryophyllene'); });
      if($id('matchFeedback')) step('feedback',wireFeedback);
      on('heroPalate','change',event=>{ state.heroPalate=event.target.value; updateHero(); });
      on('heroCandidate','change',event=>{ state.heroCandidate=event.target.value; updateHero(); });
      window.addEventListener('hashchange',route);
      each('[role="tab"]',tab=>{ tab.tabIndex=tab.getAttribute('aria-selected')==='true'?0:-1; tab.addEventListener('click',()=>chooseTab(tab)); tab.addEventListener('keydown',tabKey); });
      /* Not passed straight in: a click handler gets the click event, and
         startQrScanner read it as the camera's id, so "Start camera" asked
         for a camera that does not exist - on an iPhone a stream with no
         picture (the owner, 2026-11-17). The tab called it with nothing. */
      on('startScannerButton','click',()=>startQrScanner());
      on('stopScannerButton','click',()=>stopQrScanner());
      on('cameraSelect','change',event=>switchCamera(event.target.value));
      on('chooseQrImageButton','click',()=>{ const f=$id('qrImageFile'); if(f) f.click(); });
      on('qrImageFile','change',event=>{ const file=event.target.files[0]; if(file) scanQrImage(file); event.target.value=''; });
      document.addEventListener('visibilitychange',()=>{ if(document.hidden) stopQrScanner(); });
      on('palateSamples','click',event=>{ const button=event.target.closest('.sample-chip'); if(!button)return; const id=button.dataset.profile; const i=state.palateIds.indexOf(id); if(i>=0){ if(state.palateIds.length>1||(state.starter.picks.length&&!state.saved.some(isLiked))) state.palateIds.splice(i,1); } else state.palateIds.push(id); renderSampleButtons(); updateFullResult(); });
      on('candidateSamples','click',event=>{ const button=event.target.closest('.sample-chip'); if(!button)return; state.appCandidate=button.dataset.profile; renderSampleButtons(); updateFullResult(); });
      on('addRowButton','click',()=>addManualRow());
      on('manualRows','click',event=>{ const button=event.target.closest('.remove-row'); if(button&&document.querySelectorAll('#manualRows tr').length>1) button.closest('tr').remove(); });
      on('saveManualButton','click',()=>useManualJar('add'));
      on('compareManualButton','click',()=>useManualJar('compare'));
      on('validateUrlButton','click',validateUrl);
      /* The link box, tapped low on a phone, was covered by the keyboard: its
         panel goes up first, at once, so the box sits above where the keyboard opens. */
      on('coaUrl','focus',()=>revealPanel('url','instant'));
      on('resultAddButton','click',addComparedJar);
      on('exportButton','click',exportSaved);
      on('importButton','click',()=>{ const f=$id('importFile'); if(f) f.click(); });
      on('importFile','change',event=>{ const file=event.target.files[0]; event.target.value=''; if(file) importSaved(file); });
      on('clearButton','click',()=>{ if(confirm('Delete all locally saved NOSE profiles?')){ state.saved=[]; setStarter([],state.starter.skipped); persistSaved(); try { localStorage.removeItem(VOTED_KEY); } catch {} updateSavedSummary(); dropMissingJars(); } });
      on('palateBackupButton','click',backupPalate);
      on('palateRestoreButton','click',restorePalate);
      step('route',route);
    }


    init();
  })();
