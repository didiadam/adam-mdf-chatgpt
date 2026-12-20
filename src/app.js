const $=id=>document.getElementById(id);
let rowId=0, lastReport=null;

function addRow(name='',l='',w='',q=1,rot=false){
  const tr=document.createElement('tr');
  tr.dataset.row=++rowId;
  tr.innerHTML=`<td><input aria-label="اسم القطعة" value="${name}"></td><td><input aria-label="الطول" type="number" min="1" value="${l}"></td><td><input aria-label="العرض" type="number" min="1" value="${w}"></td><td><input aria-label="العدد" type="number" min="1" step="1" value="${q}"></td><td><input aria-label="السماح بالتدوير" type="checkbox" ${rot?'checked':''}></td><td><button class="danger" type="button">حذف</button></td>`;
  tr.querySelector('button').onclick=()=>tr.remove();
  $('parts').appendChild(tr);
}

function getParts(){
  const out=[]; let uid=0;
  for(const tr of $('parts').rows){
    const i=tr.querySelectorAll('input');
    const name=i[0].value.trim()||'قطعة', l=+i[1].value, w=+i[2].value, q=+i[3].value, rot=i[4].checked;
    if(!(l>0&&w>0&&q>0&&Number.isInteger(q))) throw Error('راجع قياسات القطع والكميات؛ خاصها تكون أرقام موجبة والكمية عدد صحيح.');
    for(let n=0;n<q;n++) out.push({id:++uid,name,l,w,rot,serial:n+1});
  }
  return out;
}

// تحقق صارم من الحدود وعدم التداخل داخل كل لوح
function verifyLayout(sheets, L, W, K) {
  const eps = 1e-6;
  const report = [];
  sheets.forEach((s, si) => {
    let overlaps = 0, outOfBounds = 0;
    for (let i = 0; i < s.placed.length; i++) {
      const a = s.placed[i];
      if (a.x < -eps || a.y < -eps || a.x + a.w > L + eps || a.y + a.h > W + eps) {
        outOfBounds++;
      }
      for (let j = i + 1; j < s.placed.length; j++) {
        const b = s.placed[j];
        const sepX = (a.x + a.w + K <= b.x + eps) || (b.x + b.w + K <= a.x + eps);
        const sepY = (a.y + a.h + K <= b.y + eps) || (b.y + b.h + K <= a.y + eps);
        if (!sepX && !sepY) overlaps++;
      }
    }
    report.push({ sheet: si + 1, overlaps, outOfBounds, count: s.placed.length });
  });
  const ok = report.every(r => r.overlaps === 0 && r.outOfBounds === 0);
  return { ok, report };
}

// Guillotine Shelf/Strip Packer مع احترام Kerf والتدوير المسموح فقط
function packGuillotinePass(parts, L, W, K, comparator) {
  const queue = [...parts].sort(comparator).map(p => {
    const opts = p.rot
      ? [{ w: p.l, h: p.w, rot: false }, { w: p.w, h: p.l, rot: true }]
      : [{ w: p.l, h: p.w, rot: false }];
    const valid = opts.filter(o => o.w <= L && o.h <= W);
    if (!valid.length) throw Error(`القطعة ${p.name} (${p.l}×${p.w}) أكبر من اللوح.`);
    return { ...p, valid };
  });

  const sheets = [];
  while (queue.length) {
    const placed = [], cuts = [];
    let curY = 0;

    while (queue.length && curY < W) {
      let bestIdx = -1, bestOpt = null, bestScore = Infinity;
      for (let i = 0; i < queue.length; i++) {
        for (const o of queue[i].valid) {
          if (o.h <= W - curY) {
            const leftoverY = (W - curY) - o.h;
            const score = leftoverY * 10 - (o.w * o.h) / 10000;
            if (score < bestScore) {
              bestScore = score;
              bestIdx = i;
              bestOpt = o;
            }
          }
        }
      }
      if (bestIdx === -1) break;

      const stripItem = queue.splice(bestIdx, 1)[0];
      const stripH = bestOpt.h;
      let curX = 0;

      placed.push({
        ...stripItem, x: curX, y: curY, w: bestOpt.w, h: bestOpt.h,
        rotated: bestOpt.rot, num: placed.length + 1
      });
      curX += bestOpt.w + K;

      while (curX < L) {
        let pickIdx = -1, pickOpt = null, minRemW = Infinity;
        for (let i = queue.length - 1; i >= 0; i--) {
          for (const o of queue[i].valid) {
            if (o.h <= stripH && o.w <= L - curX) {
              const remW = (L - curX) - o.w;
              if (remW < minRemW) {
                minRemW = remW;
                pickIdx = i;
                pickOpt = o;
              }
            }
          }
        }
        if (pickIdx === -1) break;

        const item = queue.splice(pickIdx, 1)[0];
        cuts.push({ x1: curX - K / 2, y1: curY, x2: curX - K / 2, y2: curY + stripH });
        placed.push({
          ...item, x: curX, y: curY, w: pickOpt.w, h: pickOpt.h,
          rotated: pickOpt.rot, num: placed.length + 1
        });
        curX += pickOpt.w + K;
      }

      curY += stripH + K;
      if (curY < W) cuts.push({ x1: 0, y1: curY - K / 2, x2: L, y2: curY - K / 2 });
    }

    if (!placed.length) throw Error('تعذر توزيع باقي القطع ضمن حدود اللوح.');
    const usedArea = placed.reduce((s, p) => s + p.w * p.h, 0);
    const freeArea = Math.max(0, L * W - usedArea);
    sheets.push({ placed, cuts, usedArea, freeArea });
    if (sheets.length > 100) throw Error('تجاوز الحد الآمن للألواح.');
  }
  return sheets;
}

function optimize(parts, L, W, K) {
  const comparators = [
    (a, b) => (b.l * b.w) - (a.l * a.w) || Math.max(b.l, b.w) - Math.max(a.l, a.w),
    (a, b) => Math.max(b.l, b.w) - Math.max(a.l, a.w) || (b.l * b.w) - (a.l * a.w),
    (a, b) => Math.max(b.l, b.w) - Math.max(a.l, a.w) || Math.min(b.l, b.w) - Math.min(a.l, a.w),
    (a, b) => (a.l * a.w) - (b.l * b.w)
  ];

  let bestSheets = null;
  for (const cmp of comparators) {
    const candidate = packGuillotinePass(parts, L, W, K, cmp);
    const check = verifyLayout(candidate, L, W, K);
    if (!check.ok) continue;

    if (!bestSheets || candidate.length < bestSheets.length) {
      bestSheets = candidate;
    } else if (candidate.length === bestSheets.length) {
      const candUsed = candidate.reduce((s, x) => s + x.usedArea, 0);
      const bestUsed = bestSheets.reduce((s, x) => s + x.usedArea, 0);
      if (candUsed > bestUsed) bestSheets = candidate;
    }
  }
  if (!bestSheets) throw Error('فشل التحقق الهندسي من التوزيع.');
  return bestSheets;
}

function drawSheetSVG(s,idx,L,W,K){
  const wrap=document.createElement('div'); wrap.className='sheet';
  const head=document.createElement('div'); head.className='sheethead';
  head.innerHTML=`<b>اللوح ${idx+1}</b><span>${L}×${W} mm | Kerf ${K} mm | قطع: ${s.placed.length}</span>`;
  const btnPng=document.createElement('button'); btnPng.className='secondary no-print'; btnPng.textContent='تصدير PNG';
  head.appendChild(btnPng); wrap.appendChild(head);

  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('viewBox',`0 0 ${L} ${W}`); svg.setAttribute('class','board');

  s.placed.forEach((p,i)=>{
    const r=document.createElementNS(svg.namespaceURI,'rect');
    r.setAttribute('x',p.x); r.setAttribute('y',p.y); r.setAttribute('width',p.w); r.setAttribute('height',p.h);
    r.setAttribute('fill',`hsl(${(i*53+30)%360} 45% 74%)`); r.setAttribute('stroke','#1b241d'); r.setAttribute('stroke-width',4);
    svg.appendChild(r);
    const t=document.createElementNS(svg.namespaceURI,'text');
    t.setAttribute('x',p.x+p.w/2); t.setAttribute('y',p.y+p.h/2);
    t.setAttribute('text-anchor','middle'); t.setAttribute('dominant-baseline','middle');
    t.setAttribute('font-size',Math.max(24,Math.min(56,p.w/6,p.h/3)));
    t.setAttribute('fill','#131a15'); t.setAttribute('font-weight','700');
    t.textContent=`#${p.num} ${p.name} ${p.w}×${p.h}${p.rotated?' (R)':''}`;
    svg.appendChild(t);
  });

  s.cuts.forEach(c=>{
    const l=document.createElementNS(svg.namespaceURI,'line');
    l.setAttribute('x1',c.x1); l.setAttribute('y1',c.y1); l.setAttribute('x2',c.x2); l.setAttribute('y2',c.y2);
    l.setAttribute('stroke','#b8292f'); l.setAttribute('stroke-width',Math.max(3,K)); l.setAttribute('stroke-dasharray','18 10');
    svg.appendChild(l);
  });

  btnPng.onclick=()=>{
    const canvas=document.createElement('canvas'); canvas.width=L; canvas.height=W;
    const ctx=canvas.getContext('2d');
    const xml=new XMLSerializer().serializeToString(svg);
    const img=new Image();
    img.onload=()=>{
      ctx.fillStyle='#f3f4ec'; ctx.fillRect(0,0,L,W); ctx.drawImage(img,0,0,L,W);
      const a=document.createElement('a'); a.download=`ADAM_MDF_BOARD_${idx+1}.png`; a.href=canvas.toDataURL('image/png'); a.click();
    };
    img.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(xml);
  };

  wrap.appendChild(svg);
  const info=document.createElement('div'); info.className='notice'; info.style.marginTop='6px';
  info.textContent=`المساحة الصافية للقطع: ${(s.usedArea/1e6).toFixed(2)} m² • المتبقي التقريبي: ${(s.freeArea/1e6).toFixed(2)} m²`;
  wrap.appendChild(info);
  return wrap;
}

function collectState(){
  return {
    L:+$('boardL').value, W:+$('boardW').value, thick:+$('thick').value,
    kerf:+$('kerf').value, availBoards:+$('availBoards').value, price:+$('price').value,
    rows:[...$('parts').rows].map(tr=>{const i=tr.querySelectorAll('input');return [i[0].value,i[1].value,i[2].value,i[3].value,i[4].checked];})
  };
}
function saveAuto(){localStorage.setItem('adamMdfAuto',JSON.stringify(collectState()));}

function refreshProjects(){
  const db=JSON.parse(localStorage.getItem('adamMdfProjects')||'{}');
  $('projList').innerHTML=Object.keys(db).map(k=>`<option value="${k}">${k}</option>`).join('');
}
$('saveProj').onclick=()=>{
  const name=$('projName').value.trim(); if(!name) return alert('اكتب اسم المشروع أولاً.');
  const db=JSON.parse(localStorage.getItem('adamMdfProjects')||'{}');
  db[name]=collectState(); localStorage.setItem('adamMdfProjects',JSON.stringify(db)); refreshProjects();
};
$('loadProj').onclick=()=>{
  const db=JSON.parse(localStorage.getItem('adamMdfProjects')||'{}');
  const d=db[$('projList').value]; if(!d) return;
  $('boardL').value=d.L;$('boardW').value=d.W;$('thick').value=d.thick;$('kerf').value=d.kerf;$('availBoards').value=d.availBoards??0;$('price').value=d.price??0;
  $('parts').innerHTML=''; (d.rows||[]).forEach(r=>addRow(...r)); saveAuto();
};
$('delProj').onclick=()=>{
  const db=JSON.parse(localStorage.getItem('adamMdfProjects')||'{}');
  delete db[$('projList').value]; localStorage.setItem('adamMdfProjects',JSON.stringify(db)); refreshProjects();
};

$('add').onclick=()=>addRow();
$('sample').onclick=()=>{
  $('parts').innerHTML='';
  addRow('جنب',720,560,2,false);
  addRow('رف',700,550,3,false);
  addRow('باب',710,350,1,false);
  addRow('قاع',700,560,1,false);
  saveAuto();
};

$('calculate').onclick=()=>{
  try{
    const L=+$('boardL').value,W=+$('boardW').value,K=+$('kerf').value,avail=+$('availBoards').value,price=+$('price').value;
    if(!(L>0&&W>0&&K>=0)) throw Error('راجع أبعاد اللوح وعرض الشفرة.');
    const parts=getParts(); if(!parts.length) throw Error('أضف قطعة واحدة على الأقل.');
    const sheets=optimize(parts,L,W,K);
    const audit = verifyLayout(sheets, L, W, K);
    const totalOverlaps = audit.report.reduce((s, r) => s + r.overlaps, 0);
    const totalOut = audit.report.reduce((s, r) => s + r.outOfBounds, 0);
    $('verifyStatus').innerHTML = audit.ok
      ? `<span class="ok">✓ تم التحقق: 0 تداخل، 0 خروج عن الحدود (Kerf ${K} mm محترم).</span>`
      : `<span class="warn">✕ تنبيه هندسي: ${totalOverlaps} تداخل، ${totalOut} خارج الحدود.</span>`;

    const used=sheets.length, rem=avail-used;
    const totalArea=L*W*used, usedArea=sheets.reduce((s,x)=>s+x.usedArea,0), wastePct=100*Math.max(0,totalArea-usedArea)/totalArea;

    $('reqBoards').textContent=used;
    $('remBoards').textContent=rem;
    $('pieceCount').textContent=parts.length;
    $('waste').textContent=wastePct.toFixed(1)+'%';
    $('stockStatus').innerHTML=avail<=0?'تنبيه: لم تُدخل عدد الألواح المتوفرة.':(rem>=0?`<span class="ok">✓ الألواح المتوفرة كافية (المتبقي: ${rem} لوح).</span>`:`<span class="warn">✕ الألواح المتوفرة غير كافية (ينقصك: ${Math.abs(rem)} لوح).</span>`);
    $('cost').textContent=price>0?`تكلفة الألواح المستعملة: ${used*price} DH`:'';

    $('printHeader').innerHTML=`<h3>ADAM MDF CUT — ${$('projName').value||'مشروع ورشة'}</h3><p>اللوح: ${L}×${W}×${$('thick').value} mm | Kerf: ${K} mm | الألواح المستعملة: ${used}</p>`;
    $('printPartsWrap').innerHTML=`<table><thead><tr><th>القطعة</th><th>الطول</th><th>العرض</th><th>العدد</th><th>تدوير</th></tr></thead><tbody>${[...$('parts').rows].map(tr=>{const i=tr.querySelectorAll('input');return `<tr><td>${i[0].value}</td><td>${i[1].value}</td><td>${i[2].value}</td><td>${i[3].value}</td><td>${i[4].checked?'نعم':'لا'}</td></tr>`}).join('')}</tbody></table>`;

    $('drawings').innerHTML='';
    sheets.forEach((s,i)=>$('drawings').appendChild(drawSheetSVG(s,i,L,W,K)));
    $('results').hidden=false;
    $('results').scrollIntoView({behavior:'smooth'});
    lastReport=`ADAM MDF CUT
الألواح المستعملة: ${used} | المتوفر: ${avail} | المتبقي: ${rem}
مجموع القطع: ${parts.length}
المساحة غير المستغلة تقريباً: ${wastePct.toFixed(1)}%`;
    saveAuto();
  }catch(e){alert(e.message);}
};

$('exportPdf').onclick=()=>window.print();
$('shareWa').onclick=()=>{
  if(!lastReport) return;
  window.open('https://wa.me/?text='+encodeURIComponent(lastReport),'_blank');
};

try{
  const d=JSON.parse(localStorage.getItem('adamMdfAuto'));
  if(d){$('boardL').value=d.L;$('boardW').value=d.W;$('thick').value=d.thick;$('kerf').value=d.kerf;$('availBoards').value=d.availBoards??2;$('price').value=d.price??0;(d.rows||[]).forEach(r=>addRow(...r));}
}catch(e){}
if(!$('parts').rows.length) addRow();
refreshProjects();
