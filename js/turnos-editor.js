import {contrast,quickBook,entry,col,coords} from './turnos-libro.js?v=3';
const table='haiku_turnos_excel';
export async function mount(host,uid,db){
    const root=host.attachShadow({mode:'open'});
    root.innerHTML=`<link rel="stylesheet" href="./js/turnos-editor.css?v=5">
    <section>
    <header><strong>Turnos totales</strong><span role="status">Abriendo copia privada…</span>
    <button id="save">Guardar</button><button id="down">↓ Descargar Excel</button><button id="full" title="Pantalla completa" aria-label="Pantalla completa">⛶</button></header>
    <div class="tools">
    <select id="sheet" aria-label="Hoja"><option value="3">MASAJES</option><option value="2">Turnos totales ok</option></select>
    <button id="add">+ Masajista</button><button id="pay">+ Pago</button><button id="more">+ Filas</button>
    <button id="undo" aria-label="Deshacer" title="Deshacer">↶</button><button id="redo" aria-label="Rehacer" title="Rehacer">↷</button>
    <input type="search" id="find" placeholder="Buscar en la hoja" aria-label="Buscar en la hoja">
    <button id="next">Buscar</button></div>
    <div class="format"><button id="color" title="Color de relleno" aria-haspopup="dialog"><i></i> Color</button>
    <button id="bold" title="Negrita (Ctrl+B)" aria-label="Negrita"><b>N</b></button>
    <select id="align" aria-label="Alineación"><option disabled selected>Alinear</option><option value="left">Izquierda</option><option value="center">Centro</option><option value="right">Derecha</option><option value="">Original</option></select>
    <button id="fill" title="Copiar la primera fila a celdas vacías (Ctrl+D)">Rellenar ↓</button>
    <select id="zoom" aria-label="Zoom"><option value=".75">75%</option><option value=".9">90%</option><option value="1" selected>100%</option><option value="1.15">115%</option><option value="1.35">135%</option></select>
    <span id="summary" aria-live="polite"></span></div>
    <div class="editing"><b id="ref"></b><input id="value" aria-label="Valor de celda" autocomplete="off"><button id="ok" aria-label="Aceptar edición">✓</button></div>
    <div class="scroll" tabindex="0" aria-label="Planilla editable"><table></table></div>
    <footer>Shift + flechas selecciona celdas. Ctrl + C copia el rango. Doble clic para editar. Enter baja y Tab avanza. Las fechas usan día/mes/año.</footer>
    <dialog><form><strong>Nueva sección de masajes</strong><label>Masajista<input id="name" required maxlength="90" placeholder="Nombre"></label>
    <label>Mes y año<input type="month" id="month" required></label>
    <div><button type="button" id="cancel">Cancelar</button> <button id="create">Crear sección</button></div></form></dialog>
    <dialog id="payment"><form>
    <strong>Registrar masaje</strong>
    <label>Masajista y período<select id="sections" required></select></label>
    <label>Fecha del masaje<input type="date" id="date" required min="1900-01-01"></label>
    <label>Huésped<input id="guest" maxlength="160" required></label>
    <label>Fecha de check-in<input type="date" id="arrival" min="1900-01-01"></label>
    <label>Cabaña<input id="cabin" maxlength="40"></label>
    <label>Tipo de masaje<input id="type" maxlength="250" required></label>
    <label>Monto en pesos<input type="number" min="0" max="999999999" step="1" id="amount" required></label>
    <label>Estado o comprobante<input id="receipt" maxlength="160" value="POR PAGAR" list="states" required></label>
    <datalist id="states"><option>POR PAGAR</option><option>PAGADO CAJA CHICA</option><option>PAGADO TRANSFERENCIA</option></datalist>
    <div><button type="button" id="cancelPay">Cancelar</button> <button>Registrar en la hoja</button></div>
    </form></dialog>
    <dialog id="palette" aria-labelledby="colorTitle">
    <div><strong id="colorTitle">Color de relleno</strong> <b id="area"></b></div>
    <div id="swatches"></div>
    <div class="customRow"><label>Personalizado <input type="color" id="custom" value="#ffeb85"></label><button id="useColor">Aplicar</button></div>
    <div class="customRow"><button id="resetColor">Restaurar original</button><button id="closeColor">Cancelar</button></div>
    </dialog>
    </section>`;
    const $=s=>root.querySelector(s), status=$('[role=status]'), grid=$('table'),scroll=$('.scroll'),input=$('#value');
    const say=(msg,warning=false)=>{status.textContent=msg;status.classList.toggle('warn',warning)};
    const query=()=>db.from(table);
    const active=()=>host.isConnected && window.haikuSesion?.auth?.id===uid;
    $('section').inert=true;
    async function fetchRow(columns){
        const {data,error}=await query().select(columns).eq('propietario',uid).single();
        if(error||!data||!active())throw Error('No se pudo leer la copia privada.');
        return data;
    }
    async function bounded(task,ms){
        let timer;
        try{
            return await Promise.race([task,new Promise((_,reject)=>{
                timer=setTimeout(()=>reject(Error('Se agotó el tiempo de carga.')),ms);
            })]);
        }finally{clearTimeout(timer)}
    }
    const data=await bounded(fetchRow('vista_gzip,cambios,revision'),15000);
    say('Preparando las hojas…');
    const book=await bounded(quickBook(data.vista_gzip,async()=> (await fetchRow('original')).original),20000);
    if(!active())throw Error('Sesión interrumpida');
    $('section').inert=false;
    let changes=data.cambios,rev=data.revision,dirty=false,saving=false,conflict=false,timer;
    let i=3,ref='A2',selected,positions={},skip=new Set(),history=[],future=[],draft=false;
    const last={2:book.sheets[2].last+10,3:book.sheets[3].last+14};
    const sheet=()=>book.sheets[i], get=k=>changes[i]?.[k]??sheet().cells[k];
    const maxX=()=>i===3?22:50;
    const message=()=>say('Guardado en tu cuenta · copia privada');
    const leave=e=>{if(dirty||saving||draft){e.preventDefault();e.returnValue=''}};
    window.addEventListener('beforeunload',leave);
    let leyendo=false;
    const ocupado=()=>!active()||dirty||saving||conflict||draft||root.querySelector('dialog[open]')||root.activeElement===input;
    host.refrescar=async()=>{
        if(leyendo||ocupado())return;
        leyendo=true;
        const anterior=rev;
        try{
            const version=await bounded(fetchRow('revision'),12000);
            if(version.revision===rev||ocupado()||rev!==anterior)return;
            const reciente=await bounded(fetchRow('cambios,revision'),15000);
            if(ocupado()||rev!==anterior||reciente.revision<=rev)return;
            changes=reciente.cambios;rev=reciente.revision;history=[];future=[];
            $('#undo').disabled=$('#redo').disabled=true;
            render();say('Planilla actualizada desde tu cuenta.');
        }catch{if(active()&&!dirty&&!saving)say('No se pudo actualizar. Reintenta la sincronización.',true);}
        finally{leyendo=false;}
    };
    host.cleanup=()=>{clearTimeout(timer);window.removeEventListener('beforeunload',leave);$('dialog').close()};
    async function save(){
        clearTimeout(timer);
        if(!active()||conflict||saving||!dirty)return;
        saving=true;const snap=changes;
        say('Guardando…');
        try{
            const r=await query().update({cambios:snap,revision:rev+1}).eq('propietario',uid).eq('revision',rev).select('revision');
            if(r.error)throw r.error;
            if(!r.data?.length){
                conflict=true;
                say('Hay otra versión. Descarga tu copia antes de recargar. No se sobrescribieron datos.',true);
                return;
            }
            rev++;dirty=snap!==changes;
            if(!dirty)message();
        }catch{say('Sin guardar. Reintenta con Guardar o descarga una copia.',true);return}
        finally{saving=false}
        if(dirty)save();
    }
    function apply(next,full=true){
        changes=next;dirty=true;
        $('#undo').disabled=!history.length;$('#redo').disabled=!future.length;
        if(full)render();
        if(!conflict){say('Cambios pendientes');clearTimeout(timer);timer=setTimeout(save,450)}
    }
    function remember(){
        history.push(changes);if(history.length>60)history.shift();future=[];
    }
    function update(items,merge){
        remember();
        const next={...changes,[i]:{...changes[i],...items}};
        if(merge)next.merges=[...(changes.merges||[]),merge];
        apply(next,!!merge||Object.keys(items).length>1);
        if(!merge)for(const k in items)if(positions[k])paint(positions[k],k);
    }
    function paint(td,k){
        const c=get(k),style=book.xf[c?.s||0];
        td.textContent=book.display(c);td.title=td.textContent;
        const color=changes.fills?.[i]?.[k];
        td.style.backgroundColor=color||style.bg||'';
        td.style.color=color?contrast(color):style.color||'';
        const fmt=changes.styles?.[i]?.[k];
        td.style.fontWeight=(fmt?.bold??style.bold)?'700':'400';
        td.style.textAlign=fmt?.align||(typeof c?.v==='number'?'right':td.colSpan>1?'center':'left');
        td.classList.toggle('edited',!!changes[i]?.[k] && c.v!=='' && !td.matches('.heading,.labels'));
    }
    // Keep the original cell active while the other end moves with Shift.
    let tip, range, marked=[];
    const palette=$('#palette'),custom=$('#custom');
    const swatches=[
        ['Amarillo','#ffeb85'],['Verde','#b5e5ae'],['Celeste','#afe4fa'],['Rosa','#ffbdcd'],['Naranjo','#ffc68e'],['Lavanda','#d8c6ff'],
        ['Dorado','#d7ab38'],['Esmeralda','#14765f'],['Azul','#215493'],['Cereza','#89173d'],['Rojo','#db3838'],['Violeta','#6947a0'],
        ['Blanco','#ffffff'],['Marfil','#fff6e0'],['Gris claro','#e1e4e8'],['Gris','#9498a1'],['Grafito','#383841'],['Negro','#000000']
    ];
    function chooseColor(color){
        // Keep formatting separate so recoloring never rewrites a payment or formula.
        const cells=range?marked:[selected],fills={...changes.fills?.[i]};
        let changed=false;
        for(const td of cells){
            const k=td.dataset.k;
            if((fills[k]||null)===color)continue;
            if(color)fills[k]=color;else delete fills[k];
            changed=true;
        }
        if(changed){
            remember();
            apply({...changes,fills:{...changes.fills,[i]:fills}},false);
            for(const td of cells)paint(td,td.dataset.k);
        }
        if(color)custom.value=color;
        $('#color i').style.background=color||'transparent';
        palette.close();
        scroll.focus({preventScroll:true});
    }
    for(const [name,color] of swatches){
        const btn=document.createElement('button');
        btn.title=name;btn.setAttribute('aria-label',name);
        btn.style.background=color;btn.onclick=()=>chooseColor(color);
        $('#swatches').append(btn);
    }
    $('#color').onclick=()=>{
        $('#area').textContent=$('#ref').textContent;
        const current=changes.fills?.[i]?.[ref];
        if(current)custom.value=current;
        palette.showModal();
    };
    $('#useColor').onclick=()=>chooseColor(custom.value);
    $('#resetColor').onclick=()=>chooseColor(null);
    $('#closeColor').onclick=()=>palette.close();
    function stats(){
        const nums=[];let count=0;
        for(const td of marked){
            const c=get(td.dataset.k);
            if(c?.v!=null&&c.v!=='')count++;
            if(typeof c?.v==='number'&&!c.date)nums.push(c.v);
        }
        const sum=nums.reduce((a,b)=>a+b,0);
        const fmt=n=>n.toLocaleString('es-CL',{maximumFractionDigits:2});
        $('#summary').textContent=range?'Datos '+count+(nums.length?'   ·   Suma '+fmt(sum)+'   ·   Promedio '+fmt(sum/nums.length)+'   ·   Mín '+fmt(Math.min(...nums))+'   ·   Máx '+fmt(Math.max(...nums)):''):'';
        $('#fill').disabled=!range||range.top===range.bottom;
    }
    function format(field,value){
        const cells=range?marked:[selected],styles={...changes.styles?.[i]};
        for(const td of cells){
            const k=td.dataset.k,style={...styles[k]};
            if(value===null)delete style[field];else style[field]=value;
            if(Object.keys(style).length)styles[k]=style;else delete styles[k];
        }
        remember();
        apply({...changes,styles:{...changes.styles,[i]:styles}},false);
        for(const td of cells)paint(td,td.dataset.k);
        scroll.focus({preventScroll:true});
    }
    $('#bold').onclick=()=>format('bold',selected.style.fontWeight!=='700');
    $('#align').onchange=e=>{format('align',e.target.value||null);e.target.selectedIndex=0};
    $('#zoom').onchange=e=>{grid.style.zoom=e.target.value;revealCell(selected)};
    $('#fill').onclick=()=>{
        if(!range||range.bottom===range.top)return;
        const {top,left,right,bottom}=range,items={};
        if(marked.some(td=>td.colSpan>1||td.rowSpan>1)){
            $('#summary').textContent='Selecciona un rango sin celdas combinadas.';return;
        }
        for(let x=left;x<=right;x++){
            const first=get(col(x)+top);
            if(!first||first.v==='')continue;
            for(let y=top+1;y<=bottom;y++){
                const k=col(x)+y;
                if((get(k)?.v??'')!==''){
                    $('#summary').textContent='Hay datos debajo. Selecciona solo el origen y filas vacías.';return;
                }
                items[k]={...first,s:get(k)?.s||first.s};
            }
        }
        if(Object.keys(items).length){update(items);scroll.focus({preventScroll:true})}
    };
    function clearRange(){
        for(const td of marked)td.classList.remove('in-range');
        marked=[];range=null;tip=ref;stats();
        $('#ref').textContent=ref;
        $('#color i').style.background=changes.fills?.[i]?.[ref]||'transparent';
    }
    function revealCell(td){
        const a=td.getBoundingClientRect(),b=scroll.getBoundingClientRect();
        if(a.top<b.top+32 || a.bottom>b.bottom)scroll.scrollTop+=a.top-b.top-65;
        if(a.left<b.left+42)scroll.scrollLeft+=a.left-b.left-44;
        else if(a.right>b.right)scroll.scrollLeft+=a.right-b.right+16;
    }
    function extend(k){
        clearRange();
        if(k===ref){revealCell(selected);return}
        tip=k;
        const [ax,ay]=coords(ref),[bx,by]=coords(k);
        let left=Math.min(ax,bx),right=Math.max(ax,bx),top=Math.min(ay,by),bottom=Math.max(ay,by);
        // Include complete merged cells, even if only their far edge was touched.
        let expanded;
        do{
            expanded=false;
            for(const merge of sheet().merges.concat(i===3?changes.merges||[]:[])){
                const [a,b]=merge.split(':'),[x,y]=coords(a),[xx,yy]=coords(b);
                if(xx<left||x>right||yy<top||y>bottom)continue;
                if(x<left||xx>right||y<top||yy>bottom){
                    left=Math.min(left,x);right=Math.max(right,xx);
                    top=Math.min(top,y);bottom=Math.max(bottom,yy);expanded=true;
                }
            }
        }while(expanded);
        range={left,right,top,bottom};
        for(let y=top;y<=bottom;y++)for(let x=left;x<=right;x++){
            const td=positions[col(x)+y];
            if(td){marked.push(td);td.classList.add('in-range')}
        }
        $('#ref').textContent=col(left)+top+':'+col(right)+bottom;
        stats();revealCell(positions[k]);
    }
    function select(k,reveal=false){
        if(!positions[k])return;
        selected?.classList.remove('current');selected=positions[k];ref=k;
        clearRange();selected.classList.add('current');
        input.value=book.display(get(k),true);draft=false;
        if(reveal)revealCell(selected);
    }
    // Follow merged titles and header rows, including sections created in Haku.
    function massageBlocks(end){
        const blocks=new Map();
        if(i!==3)return blocks;
        for(let r=1;r<end;r++){
            if(!/^fecha/i.test(get('A'+(r+1))?.v||'') || !get('A'+r)?.v)continue;
            let last=r+1;
            for(let y=r+2;y<=end;y++){
                if(/^fecha/i.test(get('A'+(y+1))?.v||''))break;
                if(![...'ABCDEF'].some(x=>{
                    const c=get(x+y);
                    return c && (c.v!=='' || [43,114,117,120,131].includes(c.s));
                }))break;
                last=y;
            }
            for(let y=r;y<=last;y++)blocks.set(y,{first:r,last});
        }
        return blocks;
    }
    function render(){
        const end=Math.max(last[i],...Object.keys(changes.styles?.[i]||{}).map(k=>coords(k)[1]),...Object.keys(changes.fills?.[i]||{}).map(k=>coords(k)[1]),...Object.keys(changes[i]||{}).map(k=>coords(k)[1]+3));
        positions={};skip=new Set();const spans={};
        for(const range of sheet().merges.concat(i===3?changes.merges||[]:[])){
            const [start,finish]=range.split(':'),[x,y]=coords(start),[xx,yy]=coords(finish);
            spans[start]=[xx-x+1,yy-y+1];
            for(let r=y;r<=yy;r++)for(let a=x;a<=xx;a++)if(a!==x||r!==y)skip.add(col(a)+r);
        }
        const blocks=massageBlocks(end);
        const body=document.createElement('tbody');
        const tr=body.insertRow();tr.append(document.createElement('th'));
        for(let x=1;x<=maxX();x++){
            const h=document.createElement('th');h.textContent=col(x);
            const w=i===3?[113,184,120,84,275,105,195][x-1]||98:Math.max(58,sheet().widths[x]||106);
            h.style.width=w+'px';if(sheet().hidden.includes(x)){h.title='Columna oculta en Excel';h.textContent+=' ·'}
            tr.append(h)
        }
        for(let y=1;y<=end;y++){
            const row=body.insertRow(),h=document.createElement('th');h.textContent=y;row.append(h);
            for(let x=1;x<=maxX();x++){
                const k=col(x)+y;if(skip.has(k))continue;
                const td=row.insertCell();positions[k]=td;td.dataset.k=k;
                if(spans[k])[td.colSpan,td.rowSpan]=spans[k];
                const block=blocks.get(y);
                if(block && x<=7 && (block.first!==y || x===1)){
                    td.classList.add('block');
                    if(x===1)td.classList.add('start');
                    if(x===7||y===block.first)td.classList.add('end');
                    if(y===block.first)td.classList.add('heading');
                    if(y===block.first+1)td.classList.add('labels');
                    if(y+td.rowSpan-1===block.last)td.classList.add('bottom');
                }
                paint(td,k);
            }
        }
        grid.replaceChildren(body);grid.style.width=Array.from(tr.cells).reduce((n,h)=>n+(parseInt(h.style.width)||42),0)+'px';
        select(positions[ref]?ref:'A1');
    }
    function cell(k,v){
        const [x,y]=coords(k);
        const s=i===3 && y>39 && x<=7 && !changes[3]?.[k] ? sheet().cells[col(x)+'4'].s : get(k)?.s||0;
        return entry(v,s,i===3&&x===6);
    }
    function commit(){
        if(!draft)return true;
        try{
            if(input.value!==book.display(get(ref),true))update({[ref]:cell(ref,input.value)});
            draft=false;input.setCustomValidity('');return true;
        }catch(e){input.setCustomValidity(e.message);input.reportValidity();return false}
    }
    function move(dx,dy,stretch=false){
        let [x,y]=coords(stretch?tip:ref);
        do{x+=dx;y+=dy}while(x>0&&x<=maxX()&&y>0&&skip.has(col(x)+y));
        if(x>0&&x<=maxX()&&y>0&&positions[col(x)+y]){
            if(stretch)extend(col(x)+y);
            else select(col(x)+y,true);
        }else if(!stretch)clearRange();
        scroll.focus({preventScroll:true});
    }
    function edit(clear=false){input.focus();if(clear)input.select();else input.setSelectionRange(input.value.length,input.value.length)}
    input.onfocus=clearRange;
    input.oninput=()=>{draft=true;input.setCustomValidity('')};
    input.onblur=commit;
    input.addEventListener('paste',e=>{
        if(/[\t\n]/.test(e.clipboardData.getData('text/plain'))){
            draft=false;input.setCustomValidity('');scroll.onpaste(e);select(ref)
        }
    });
    root.addEventListener('click',e=>{if(e.target.closest('button')&&!commit()){e.preventDefault();e.stopPropagation()}},true);
    let dragging=false;
    grid.onpointerdown=e=>{
        const k=e.target.dataset.k;
        dragging=false;
        if(e.pointerType!=='mouse'||e.button!==0||!k||!commit())return;
        dragging=true;
        if(e.shiftKey)extend(k);else select(k);
        scroll.focus({preventScroll:true});
    };
    grid.onpointerover=e=>{
        const k=e.target.dataset.k;
        if(!e.buttons)dragging=false;
        if(dragging&&e.buttons===1&&k&&tip!==k)extend(k);
    };
    grid.onclick=e=>{
        if(dragging){dragging=false;return}
        const k=e.target.dataset.k;
        if(!k||!commit())return;
        select(k);scroll.focus({preventScroll:true});
        if(matchMedia('(pointer:coarse)').matches)edit(true);
    };
    grid.ondblclick=()=>edit(true);
    $('#ok').onclick=()=>{if(commit())move(0,1)};
    function key(e){
        const ctrl=e.ctrlKey||e.metaKey;
        if(e.key==='Escape'){input.setCustomValidity('');select(ref);scroll.focus();return}
        if(e.key==='Tab'||e.key==='Enter'){
            e.preventDefault();if(commit()){const d=e.shiftKey?-1:1;move(e.key==='Tab'?d:0,e.key==='Enter'?d:0)}return;
        }
        if(ctrl&&e.key.toLowerCase()==='s'){e.preventDefault();if(commit())save();return}
        if(e.target===input)return;
        if(ctrl){
            const shortcut={b:'#bold',d:'#fill',f:'#find'}[e.key.toLowerCase()];
            if(shortcut){e.preventDefault();e.stopPropagation();if(shortcut==='#find')$('#find').select();else $(shortcut).click();return}
            if(['z','y'].includes(e.key.toLowerCase())){e.preventDefault();$(e.shiftKey||e.key==='y'?'#redo':'#undo').click()}
            return;
        }
        const dir={ArrowDown:[0,1],ArrowUp:[0,-1],ArrowRight:[1,0],ArrowLeft:[-1,0]}[e.key];
        if(dir){e.preventDefault();e.stopPropagation();move(...dir,e.shiftKey)}
        else if(e.key==='Delete'||e.key==='Backspace'){e.preventDefault();update({[ref]:cell(ref,'')});select(ref)}
        else if(e.key==='F2')edit();
        else if(e.key.length===1&&!e.altKey){e.preventDefault();edit(true);input.value=e.key;draft=true}
    }
    scroll.onkeydown=input.onkeydown=key;
    scroll.oncopy=e=>{
        e.preventDefault();
        if(!range){e.clipboardData.setData('text/plain',book.display(get(ref),true));return}
        const rows=[];
        for(let y=range.top;y<=range.bottom;y++){
            const row=[];
            for(let x=range.left;x<=range.right;x++)row.push(book.display(get(col(x)+y),true));
            rows.push(row.join('\t'));
        }
        e.clipboardData.setData('text/plain',rows.join('\n'));
    };
    scroll.onpaste=e=>{
        e.preventDefault();
        const [x,y]=range?[range.left,range.top]:coords(ref),items={};
        try{
            const lines=e.clipboardData.getData('text/plain').replace(/\r/g,'').replace(/\n$/,'').split('\n');
            lines.forEach((line,r)=>line.split('\t').forEach((v,j)=>{
                if(x+j>maxX()||y+r>5000)throw Error('El bloque excede la hoja.');
                const k=col(x+j)+(y+r);
                if(skip.has(k)){if(v)throw Error('El bloque cruza una celda combinada.');return}
                items[k]=cell(k,v)
            }));
            last[i]=Math.max(last[i],y+lines.length);update(items);select(ref)
        }catch(err){say(err.message,true)}
    };
    $('#sheet').onchange=e=>{
        if(!commit()){e.target.value=i;return}
        i=+e.target.value;ref=i===3?'A2':'B2';$('#pay').hidden=$('#add').hidden=i!==3;render();scroll.scrollTo(0,0)
    };
    $('#undo').onclick=()=>{if(history.length){future.push(changes);apply(history.pop())}};
    $('#redo').onclick=()=>{if(future.length){history.push(changes);apply(future.pop())}};
    $('#save').onclick=()=>{if(commit())save()};
    $('#down').onclick=async e=>{
        if(!commit())return;
        const b=e.currentTarget;b.disabled=true;
        try{
            b.textContent='Preparando Excel…';
            const blob=await bounded(book.download(changes),35000);
            if(!active())return;
            const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='TURNOS TOTALES.xlsx';a.click();
            setTimeout(()=>URL.revokeObjectURL(a.href),30000);
        }catch{say('No se pudo descargar. Intenta otra vez.',true)}finally{b.disabled=false;b.textContent='↓ Descargar Excel'}
    };
    $('#full').onclick=()=>{if(document.fullscreenElement===host)document.exitFullscreen();else host.requestFullscreen().catch(()=>say('Pantalla completa no disponible.',true))};
    $('#more').onclick=()=>{if(!commit())return;const y=grid.rows.length;last[i]=y+19;render();select('A'+y,true)};
    $('#add').onclick=()=>{
        if(!commit())return;
        const now=new Date();$('#month').value=now.getFullYear()+'-'+String(now.getMonth()+1).padStart(2,'0');
        $('#name').value='';$('dialog').showModal()
    };
    $('#cancel').onclick=()=>$('dialog').close();
    $('form').onsubmit=e=>{
        e.preventDefault();const name=$('#name').value.trim();if(!name)return;
        const [year,m]=$('#month').value.split('-');
        const month=new Date(+year,+m-1,1).toLocaleString('es-CL',{month:'long'});
        const y=Math.max(sheet().last,...Object.keys(changes[3]||{}).map(k=>coords(k)[1]))+2;
        const items={['A'+y]:{v:('Masajes '+name+' '+month+' '+year).toUpperCase(),s:sheet().cells.A2.s}};
        for(const x of 'ABCDEFG')items[x+(y+1)]={v:x==='G'?'PAGO / COMPROBANTE':sheet().cells[x+'3'].v,s:sheet().cells.A3.s};
        last[i]=Math.max(last[i],y+12);
        update(items,'A'+y+':F'+y);$('dialog').close();select('A'+(y+2),true);scroll.focus({preventScroll:true})
    };
    const pay=$('#payment'),form=pay.querySelector('form'),sections=$('#sections');
    $('#pay').onclick=()=>{
        if(!commit())return;
        form.reset();sections.replaceChildren();
        for(let r=1;r<grid.rows.length;r++){
            const title=get('A'+r)?.v;
            if(typeof title==='string' && (/^masajes\s/i.test(title.trim()) || /^fecha/i.test(get('A'+(r+1))?.v||''))){
                sections.add(new Option(title,r));
                if(r<=coords(ref)[1])sections.value=r;
            }
        }
        if(!sections.length){say('Crea una sección con + Masajista.',true);return}
        $('#date').value=new Date().toLocaleDateString('sv-SE');
        pay.showModal()
    };
    $('#cancelPay').onclick=()=>pay.close();
    form.onsubmit=e=>{
        e.preventDefault();
        let row=+sections.value+2;
        const cols=[...'ABCDEFG'];
        const blank=r=>[...'ABCDEFGHIJKLMNOPQRSTUV'].every(x=>!skip.has(x+r) && (get(x+r)?.v??'')==='');
        while(!blank(row)&&row<grid.rows.length&&!/^masajes\s/i.test(get('A'+row)?.v||''))row++;
        const items={};let merge;
        // If there is no space left, continue at the bottom without moving existing references.
        if(!blank(row)){
            const y=Math.max(sheet().last,...Object.keys(changes[3]||{}).map(k=>coords(k)[1]))+2;
            items['A'+y]={v:sections.selectedOptions[0].text,s:sheet().cells.A2.s};
            for(const x of cols)items[x+(y+1)]={v:x==='G'?'PAGO / COMPROBANTE':sheet().cells[x+'3'].v,s:sheet().cells.A3.s};
            row=y+2;merge='A'+y+':F'+y;
        }
        const fields=['date','guest','arrival','cabin','type','amount','receipt'];
        cols.forEach((x,j)=>{items[x+row]=entry($('#'+fields[j]).value,sheet().cells[x+'4'].s,x==='F')});
        last[i]=Math.max(last[i],row+3);
        update(items,merge);pay.close();select('F'+row,true);
    };
    $('#next').onclick=()=>{
        if(!commit())return;
        const norm=v=>v.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'');
        const q=norm($('#find').value.trim());if(!q)return;
        const keys=Object.keys(positions),n=keys.indexOf(ref)+1;
        const found=keys.slice(n).concat(keys.slice(0,n)).find(k=>norm(positions[k].textContent).includes(q));
        if(found)select(found,true);else {$('#find').setCustomValidity('Sin coincidencias');$('#find').reportValidity()}
    };
    $('#find').oninput=()=>$('#find').setCustomValidity('');
    $('#find').onkeydown=e=>{if(e.key==='Enter')$('#next').click()};
    $('#undo').disabled=$('#redo').disabled=true;render();message();
}

