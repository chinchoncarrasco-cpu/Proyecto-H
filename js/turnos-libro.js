// Patch the original OOXML package. Historic sheets, comments and drawings stay intact.

const parse = text => new DOMParser().parseFromString(text,'application/xml');
const xml = doc => new XMLSerializer().serializeToString(doc);
const all = (el,tag) => Array.from(el.getElementsByTagName(tag));
const attr = (el,key) => el?.getAttribute(key);
const rgb = n => attr(n,'rgb') && '#'+attr(n,'rgb').slice(-6);
export const col = n => n>26 ? col(Math.floor((n-1)/26))+col((n-1)%26+1) : String.fromCharCode(64+n);
export function coords(ref){
    const [,a,b] = ref.match(/^([A-Z]+)(\d+)$/);
    return [[...a].reduce((v,k)=>26*v+k.charCodeAt(0)-64,0),+b];
}
const day = 86400000;
const epoch = Date.UTC(1899,11,30);
const fmtDate = n => new Date(epoch+n*day).toISOString().slice(0,10).split('-').reverse().join('/');
const dateStyle = id => [14,15,16,17,164,165,167,168,169,170,171].includes(id);
export function entry(raw,style,money=false){
    const v=raw.trim();
    if(v.startsWith("="))throw Error("Esta vista admite valores y texto. Para fórmulas nuevas usa el Excel descargado.");
    if(!v) return {v:'',s:style};
    const iso=v.match(/^(\d{4})-(\d\d)-(\d\d)$/);
    const d=v.match(/^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{2}|\d{4})$/) ||
        (iso && [v,iso[3],iso[2],iso[1]]);
    if(d){
        const [,a,b,y]=d, year=y.length===2?2000+Number(y):+y;
        const stamp=Date.UTC(year,b-1,+a);
        if(new Date(stamp).getUTCMonth()!==b-1 || +a<1 || year<1900) throw Error('Fecha inválida. Usa día/mes/año.');
        return {v:(stamp-epoch)/day,s:style,date:true};
    }
    const num=money?v.replace(/^\$\s*/,'').replace(/\.(?=\d{3}(\.|$))/g,''):v;
    if(/^-?(0|[1-9]\d{0,14})([.,]\d+)?$/.test(num)) return {v:Number(num.replace(',','.')),s:style};
    if(raw.length>32767) throw Error('Texto demasiado largo para Excel.');
    return {v:raw,s:style};
}
export async function openBook(original){
    await import("./turnos-jszip.min.js?v=2");
    const zip=await window.JSZip.loadAsync(original,{base64:true});
    const read=async path=>parse(await zip.file('xl/'+path+'.xml').async('string'));
    const strings=all(await read('sharedStrings'),'si').map(n=>n.textContent);
    const styles=await read('styles'), fonts=all(styles,'font'), fills=all(styles,'fill');
    const xf=Array.from(styles.querySelector('cellXfs').children).map(n=>{
        const f=fonts[+attr(n,'fontId')],fill=fills[+attr(n,'fillId')];
        return {fmt:+attr(n,'numFmtId'),bold:!!f?.querySelector('b'),color:rgb(f?.querySelector('color')),bg:rgb(fill?.querySelector('fgColor'))};
    });
    const sheets={};
    for(const i of [3,2]){
        const path='worksheets/sheet'+i,doc=await read(path);
        const cells={},merges=all(doc,'mergeCell').map(n=>attr(n,'ref')),widths={},hidden=[];
        for(const n of all(doc,'col')) for(let x=+attr(n,'min');x<=Math.min(100,+attr(n,'max'));x++){
            widths[x]=Math.round(+attr(n,'width')*8);
            if(attr(n,'hidden')==='1')hidden.push(x);
        }
        let last=1;
        for(const c of all(doc,'c')){
            const ref=attr(c,'r'),s=+attr(c,'s'),t=attr(c,'t'),str=c.firstElementChild?.textContent;
            let v=str==null?'':t==='s'?strings[+str]:t==='str'||t==='inlineStr'?str:Number(str);
            if(v!=='')last=Math.max(last,coords(ref)[1]);
            cells[ref]={v,s,date:typeof v==='number' && dateStyle(xf[s]?.fmt)};
        }
        sheets[i]={path,doc,cells,merges,widths,hidden,last};
    }
    async function download(changes){
        const out=zip.clone();
        const st=styles.cloneNode(true),formats=st.querySelector('cellXfs'),extra=new Map();
        for(const i of [2,3]){
            const sheet=sheets[i],doc=sheet.doc.cloneNode(true),data=doc.querySelector('sheetData');
            const map=new Map(all(doc,'c').map(c=>[attr(c,'r'),c]));
            const rows=new Map(all(doc,'row').map(r=>[+attr(r,'r'),r]));
            const make=name=>doc.createElementNS(data.namespaceURI,name);
            for(const [ref,cell] of Object.entries(changes[i]||{})){
                const [x,y]=coords(ref);
                let row=rows.get(y);
                if(!row){
                    row=make('row');row.setAttribute('r',y);
                    data.insertBefore(row,Array.from(data.children).find(r=>+attr(r,'r')>y)||null);rows.set(y,row);
                }
                let c=map.get(ref);
                if(!c){
                    c=make('c');c.setAttribute('r',ref);
                    row.insertBefore(c,Array.from(row.children).find(b=>coords(attr(b,'r'))[0]>x)||null);
                }
                c.replaceChildren();c.removeAttribute('t');
                let s=cell.s||0;
                if(typeof cell.v==='number' && !!cell.date!==dateStyle(xf[s].fmt)){
                    if(!extra.has(s)){
                        const clone=formats.children[s].cloneNode(true);
                        clone.setAttribute('numFmtId',cell.date?169:0);clone.setAttribute('applyNumberFormat','1');
                        extra.set(s,formats.children.length);formats.append(clone);
                        formats.setAttribute('count',formats.children.length);
                    }
                    s=extra.get(s);
                }
                c.setAttribute('s',s);
                if(cell.v==='') continue;
                if(typeof cell.v==='number'){
                    const v=make('v');v.textContent=cell.v;c.append(v);
                }else{
                    c.setAttribute('t','inlineStr');
                    const is=make('is'),t=make('t');t.setAttributeNS('http://www.w3.org/XML/1998/namespace','xml:space','preserve');
                    t.textContent=cell.v;is.append(t);c.append(is);
                }
            }
            if(i===3 && changes.merges?.length){
                const m=doc.querySelector('mergeCells');
                for(const ref of changes.merges){
                    const e=make('mergeCell');e.setAttribute('ref',ref);m.append(e);
                }
                m.setAttribute('count',m.children.length);
            }
            out.file('xl/'+sheet.path+'.xml',xml(doc));
        }
        if(extra.size)out.file('xl/styles.xml',xml(st));
        return out.generateAsync({type:'blob',compression:'DEFLATE',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
    }
    return {sheets,xf,display:formatter(xf),download};
}

function formatter(xf){
    function display(c,edit=false){
        if(!c)return '';
        if(typeof c.v!=='number')return c.v;
        if(c.date)return fmtDate(c.v);
        if(!edit && xf[c.s]?.fmt===166)return '$'+c.v.toLocaleString('es-CL');
        return String(c.v).replace('.',',');
    }
    return display;
}

// The private preview contains only the two editable sheets. Keep the workbook
// untouched until export, when we need its original styles and hidden sheets.
export async function quickBook(encoded,original){
    if(encoded && window.DecompressionStream){
        try{
            const bytes=Uint8Array.from(atob(encoded),c=>c.charCodeAt(0));
            const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
            const {sheets,xf}=await new Response(stream).json();
            if(sheets[3].cells && sheets[2].cells && xf.length){
                return {sheets,xf,display:formatter(xf),download:async changes=>(await openBook(await original())).download(changes)};
            }
        }catch{ /* Older browsers can still open the original XLSX. */ }
    }
    return openBook(await original());
}
