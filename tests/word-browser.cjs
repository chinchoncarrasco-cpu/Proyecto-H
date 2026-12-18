const fs=require('node:fs'),http=require('node:http'),assert=require('node:assert/strict'),path=require('node:path');
const {chromium}=require('playwright');
const root=path.resolve(__dirname,'..');
const server=http.createServer((req,res)=>{
    const name=new URL(req.url,'http://localhost').pathname.slice(1);
    if(!/^(js|css)\/[\w.-]+$/.test(name)||!fs.existsSync(path.join(root,name)))return res.writeHead(404).end();
    res.setHeader('Content-Type',name.endsWith('.css')?'text/css':'text/javascript');
    res.end(fs.readFileSync(path.join(root,name)));
});
(async()=>{
    await new Promise(r=>server.listen(0,'127.0.0.1',r));
    const browser=await chromium.launch({executablePath:process.env.HAKU_CHROMIUM_PATH});
    try{
        const p=await browser.newPage();p.setDefaultTimeout(4500);
        const errors=[];p.on('pageerror',e=>{console.error(e);errors.push(e.message)});
        const url='http://127.0.0.1:'+server.address().port;
        await p.route(url+'/',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/css/haiku-paleta-v1.css"><link rel="stylesheet" href="/css/haiku-fuente-informativa-v1.css"><style>*{box-sizing:border-box}body{margin:0;font:14px system-ui;background:var(--cereza-lienzo)}</style>'}));
        await p.goto(url);
        const sheet={last:8,hidden:[],widths:[],merges:[],cells:{A2:{v:'Prueba',s:0}}};
        const gzip=require('node:zlib').gzipSync(JSON.stringify({sheets:{2:sheet,3:sheet},xf:[{}]})).toString('base64');
        await p.evaluate(async ({html,gzip})=>{
            document.body.append(new DOMParser().parseFromString(html,'text/html').getElementById('seccion-fuente-informativa'));
            window.haikuSesion={auth:{id:'prueba'}};
            window.rows=[];
            window.haikuSupabase={storage:{from:()=>({})},auth:{onAuthStateChange(fn){(window.listeners??=[]).push(fn)}},from(name){
                if(name==='haiku_turnos_excel'){
                    const result=()=>({data:{revision:1,cambios:{},vista_gzip:gzip}});
                    return {select(){return this},eq(){return this},single:result,maybeSingle:result};
                }
                let data=name==='haiku_apuntes_word'?rows.slice():[],action,values;
                const q={select:()=>q,order:()=>q,eq(k,v){data=data.filter(d=>d[k]===v);return q},
                    range:()=>({data}),single:()=>({data:data[0]}),
                    insert(v){action='alta';values=v;return q},update(v){values=v;return q},
                    maybeSingle(){
                        if(name!=='haiku_apuntes_word')return {data:null};
                        if(action==='alta'){rows.push(values);return {data:values}}
                        if(!data.length)return {data:null};
                        Object.assign(data[0],values);return {data:data[0]};
                    }};
                return q;
            }};
            await import('/js/haiku-fuente-informativa-v1.js');
        },{html:fs.readFileSync(path.join(root,'index.html'),'utf8'),gzip});
        const word=p.getByRole('button',{name:'Mis Word',exact:true}),paper=p.locator('.hw-paper');
        const respuestas=p.locator('[data-fuente-modo=respuestas]'),docs=p.locator('[data-fuente-modo=documentos]');
        const turnos=p.getByRole('button',{name:'Turnos y masajes',exact:true});
        const barra=p.locator('.fuente-buscar').first();
        for(const width of [1440,390,320]){
            await p.setViewportSize({width,height:760});
            await p.evaluate(w=>document.documentElement.dataset.haikuTema=w===390?'claro':'oscuro',width);
            let origen;
            for(const [boton,selector] of [[respuestas,'.fuente-texto'],[docs,'.fuente-menu-lector summary'],[turnos,'.fuente-turnos td'],[word,'.hw-paper']]){
                await boton.click();
                await p.locator(selector).first().waitFor();
                await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
                const box=await respuestas.boundingBox();
                origen??=box;
                assert.equal(box.x,origen.x);assert.equal(box.y,origen.y);
                assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),selector+width);
                if(process.env.SHOTS)await p.screenshot({path:process.env.SHOTS+'/view'+width+selector.replace(/[^a-z]/g,'')+'.png'});
                if(boton===respuestas){
                    await barra.fill('RangoPrecio');
                    await p.locator('.fuente-fila button').first().click();
                    assert.equal(await p.locator('.fuente-lista').first().isVisible(),false);
                    assert.ok((await p.locator('.fuente-texto').boundingBox()).width>width*.85);
                }else if(boton===docs){
                    await p.locator('.fuente-menu-lector summary').first().click();
                    await p.locator('[data-fuente-agregar]').waitFor();
                    if(width===1440){
                        const zip=new (require('jszip'))();
                        const par=(text,n)=>'<w:p>'+(n?'<w:pPr><w:pStyle w:val="Heading'+n+'"/></w:pPr>':'')+'<w:r><w:t>'+text+'</w:t></w:r></w:p>';
                        const body=par('Información general',1)+par('La tarifa incluye',2)+par('Terraza y fogón.').repeat(40)+par('Reservas',1)+par('La tarifa incluye',2);
                        zip.file('word/document.xml','<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'+body+'</w:body></w:document>');
                        await p.locator('[data-fuente-archivos]').setInputFiles({name:'Plantillas de recepción.docx',mimeType:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',buffer:await zip.generateAsync({type:'nodebuffer'})});
                    }else await p.locator('.fuente-menu-lector summary').first().click();
                    const outline=p.locator('.fuente-indice-word'),page=p.locator('.fuente-pagina-word');
                    await page.waitFor();
                    assert.equal(await outline.isVisible(),width===1440);
                    if(width===1440){
                        const a=await outline.boundingBox(),b=await page.boundingBox();
                        assert.ok(a.x+a.width<=b.x);
                        await p.locator('[data-fuente-ampliar]').click();
                        await p.locator('dialog[open] .fuente-indice-word').waitFor();
                        await p.locator('[data-fuente-ampliar]').click();
                    }else await p.locator('[aria-controls=fuente-esquema-docx]').click();
                    if(process.env.SHOTS)await p.screenshot({path:process.env.SHOTS+'/docx'+width+'.png'});
                    await outline.locator('input').fill('tarifa');
                    assert.equal(await outline.locator('nav button').count(),2);
                    await outline.locator('nav button').last().click();
                    assert.ok(await p.locator('.fuente-documento').evaluate(e=>e.scrollTop>0));
                    assert.equal(await outline.isVisible(),width===1440);
                    assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
                }
            }
        }
        await p.setViewportSize({width:1280,height:760});
        const side=p.locator('[data-side]'),list=p.locator('aside[aria-label="Mis documentos"]');
        await side.waitFor();
        assert.ok(await p.locator('.fuente-modos [data-side]').isVisible());
        assert.equal(await list.isVisible(),false);
        await p.locator('.hw-title').fill('Inglés en recepción');
        await paper.fill('Welcome to Haiku!');await p.keyboard.press('Control+a');
        await p.locator('[data-cmd=bold]').click();
        await p.waitForFunction(()=>rows[0]?.contenido.includes('Welcome')&&rows[0].contenido.includes('<b>'));
        await side.click();await p.locator('[data-new]').click();assert.equal(await paper.innerText(),'');
        await p.locator('.hw-title').fill('Vocabulario');await paper.fill('Key · llave');
        await p.locator('[data-save]').click();
        await side.click();
        await p.locator('.hw-search input').fill('Ingl');
        assert.equal(await p.locator('.hw-list button').count(),1);
        await p.locator('.hw-list button').filter({hasText:'Inglés'}).click();
        assert.equal(await paper.innerText(),'Welcome to Haiku!');
        assert.equal(await p.evaluate(()=>rows.length),2);
        assert.equal(await list.isVisible(),false);
        await side.click();assert.equal(await list.isVisible(),true);
        await p.keyboard.press('Escape');assert.equal(await list.isVisible(),false);
        const [d]=await Promise.all([p.waitForEvent('download'),p.locator('[data-download]').click()]);
        const bytes=await fs.promises.readFile(await d.path());
        assert.ok((await (await require('jszip').loadAsync(bytes)).file('word/document.xml').async('string')).includes('Welcome to Haiku!'));
        if(process.env.DOCX_OUT)await d.saveAs(process.env.DOCX_OUT);
        for(const [width,theme] of [[1200,'claro'],[390,'oscuro'],[320,'claro'],[1440,'oscuro']]){
            await p.setViewportSize({width,height:760});
            await p.evaluate(t=>document.documentElement.dataset.haikuTema=t,theme);
            assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),String(width));
            const w=await paper.evaluate(e=>e.clientWidth);
            await side.click();
            assert.equal(await paper.evaluate(e=>e.clientWidth),w);
            const box=await list.boundingBox();
            assert.ok(box.x>=0&&box.x+box.width<=width);
            if(process.env.SHOTS)await p.screenshot({path:process.env.SHOTS+'/docs'+width+'.png'});
            await word.click();
            assert.equal(await list.isVisible(),false);
            if(process.env.SHOTS)await p.screenshot({path:process.env.SHOTS+'/word'+width+'.png'});
        }
        if(await p.evaluate(()=>document.fullscreenEnabled)){
            await p.locator('[data-full]').click();
            await p.locator('.hw-tools [data-side]').waitFor();
            await side.click();assert.ok(await list.isVisible());
            await p.keyboard.press('Escape');
            if(await p.evaluate(()=>!!document.fullscreenElement))await p.evaluate(()=>document.exitFullscreen());
            await p.locator('.fuente-modos [data-side]').waitFor();
        }
        await p.evaluate(()=>rows[0].revision='otra');
        await paper.fill('Cambio local');
        await p.locator('[data-save]').click();
        await p.locator('[data-copy]').waitFor();
        assert.ok(await p.evaluate(()=>rows[0].contenido.includes('Welcome')));
        await p.locator('[data-copy]').click();
        await p.waitForFunction(()=>rows.length===3);
        await p.locator('[data-fuente-modo=documentos]').click();assert.equal(await paper.isVisible(),false);assert.equal(await side.isVisible(),false);
        await word.click();assert.equal(await paper.innerText(),'Cambio local');
        await side.click();await p.locator('[data-new]').click();
        await p.locator('.hw-title').fill('Idiomas');
        await paper.fill('Vocabulary');await p.keyboard.press('Control+a');
        await p.locator("[data-styles]").click();
        await p.locator('[data-level=h2]').click();
        assert.equal(await paper.locator('h2').innerText(),'Vocabulary');
        await p.locator('[data-cmd=undo]').click();assert.equal(await paper.locator('h2').count(),0);
        await p.locator('[data-cmd=redo]').click();assert.equal(await paper.locator('h2').innerText(),'Vocabulary');
        await p.locator('[data-save]').click();
        await p.waitForFunction(()=>rows.some(x=>x.contenido.includes('<h2>')));
        await p.locator('[data-index]').click();
        const entries=p.locator('.hw-sections button');
        for(const n of [5,6,1,3,4,2]){
            await p.locator("[data-styles]").click();
            await p.locator('[data-level=h'+n+']').click();
            assert.equal(await entries.first().getAttribute('data-depth'),String(n>4?n-4:n));
        }
        await p.locator('[data-styles]').click();
        await p.locator('[data-level=p]').click();
        assert.equal(await entries.count(),0);
        await paper.evaluate(e=>{
            e.innerHTML='<h1>English</h1><h2>Arrival</h2><h3>Cabin</h3><h4>Keys</h4>'+'<div>Text</div>'.repeat(55)+'<div># Português</div><div>## Chegada</div><div>### Cabana</div><div>#### Chaves</div>';
            e.dispatchEvent(new Event('input'));
        });
        assert.deepEqual(await entries.allTextContents(),['English','Arrival','Cabin','Keys','Português','Chegada','Cabana','Chaves']);
        await entries.nth(1).click();
        assert.equal(await entries.nth(1).getAttribute('aria-current'),'location');
        if(process.env.SHOTS){
            await p.locator('[data-styles]').click();
            await p.screenshot({path:process.env.SHOTS+'/styles.png'});
            await p.keyboard.press('Escape');
        }
        await p.locator('.hw-desk').evaluate(e=>e.scrollTop=300);
        await p.waitForFunction(()=>document.querySelector('.hw-sections [aria-current]')?.textContent==='Keys');
        await entries.last().click();
        assert.ok(await p.locator('.hw-desk').evaluate(e=>e.scrollTop>0));
        await p.locator('[data-save]').click();
        await p.waitForFunction(()=>rows.some(x=>x.contenido.includes('<h4>Keys</h4>')));
        await side.click();await p.locator('[data-new]').click();
        await side.click();await p.locator('.hw-list button').filter({hasText:'Idiomas'}).click();
        await entries.nth(7).waitFor();
        const offsets=await entries.evaluateAll(nodes=>nodes.slice(0,4).map(n=>parseFloat(getComputedStyle(n).paddingLeft)));
        assert.ok(offsets.every((x,i)=>!i||x>offsets[i-1]));
        const [out]=await Promise.all([p.waitForEvent('download'),p.locator('[data-download]').click()]);
        const doc=await require('jszip').loadAsync(await fs.promises.readFile(await out.path()));
        const xml=await doc.file('word/document.xml').async('string');
        for(let i=0;i<4;i++)assert.ok(xml.includes('<w:outlineLvl w:val="'+i+'"/>'));
        await p.setViewportSize({width:390,height:760});
        await entries.first().click();
        await p.waitForFunction(()=>document.querySelector("[data-level=h1]").getAttribute("aria-pressed")==="true");
        await p.locator("[data-styles]").click();
        await p.locator("[data-level=h6]").click();
        assert.equal(await paper.locator("h6").innerText(),"English");
        assert.equal(await p.locator('.hw-index').isVisible(),false);
        await p.evaluate(()=>listeners.forEach(f=>f('SIGNED_OUT')));
        assert.equal(await paper.count(),0);assert.deepEqual(errors,[]);
        console.log('OK editor, autoguardado, lista, reapertura, DOCX, conflicto, salida y vistas adaptables');
    }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>server.close());
