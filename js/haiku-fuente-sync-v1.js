// IndexedDB is the offline copy and outbox. Never upload the bundled defaults.
export async function reconciliar({db, cuenta, locales, activo, aplicar}) {
    const tabla = () => db.from('haiku_fuente_cuenta_v1');
    const bucket = db.storage.from('haiku-fuente-privada');
    const comprobar = () => { if (!activo()) throw Error('Sesión cambiada'); };
    const remotas = new Map();
    for (let desde=0; ; desde+=100) {
        comprobar();
        const {data,error}=await tabla().select('*').eq('propietario',cuenta)
            .order('id').range(desde,desde+99);
        if (error || !data) throw error || Error('Lectura incompleta');
        for (const fila of data) remotas.set(fila.id,fila);
        if (data.length<100) break;
    }
    let errores=0, conflictos=0, subidas=0, recibidas=0;
    async function descargar(r) {
        const x={usuario:cuenta,id:r.id,revision:r.revision};
        if (r.eliminada) return {...x,eliminada:true};
        let archivo=null;
        if (r.ruta) {
            if (!r.ruta.startsWith(cuenta+'/')) throw Error('Ruta incorrecta');
            const {data,error}=await bucket.download(r.ruta);
            if (error || !data) throw error || Error('Archivo pendiente');
            archivo=new File([data],r.nombre||r.titulo,{type:r.mime||data.type});
        }
        return r.formato ? {...x,titulo:r.titulo,formato:r.formato,archivo}
            : {...x,titulo:r.titulo,canal:r.canal,texto:r.texto||'',imagen:archivo};
    }
    async function enviar(x,previa) {
        comprobar();
        const revision=x.pendiente||crypto.randomUUID();
        const adjunto=x.archivo||x.imagen;
        const ruta=adjunto ? cuenta+'/'+revision : null;
        if (adjunto) {
            const {error}=await bucket.upload(ruta,adjunto,{upsert:false,contentType:adjunto.type||'application/octet-stream'});
            if (error && String(error.statusCode)!=='409' && error.error!=='Duplicate') throw error;
        }
        comprobar();
        const row={propietario:cuenta,id:x.id,revision,eliminada:!!x.eliminada,
            titulo:x.titulo??null,canal:x.canal??null,texto:x.texto??null,
            formato:x.formato??null,ruta,nombre:adjunto?.name||null,mime:adjunto?.type||null};
        const q=previa ? tabla().update(row).eq('propietario',cuenta).eq('id',x.id).eq('revision',previa.revision)
            : tabla().insert(row);
        const {error,data}=await q.select('revision').maybeSingle();
        if(error||!data) throw error||Error('Versión modificada');
        if(previa?.ruta && previa.ruta!==ruta && activo()) await bucket.remove([previa.ruta]).catch(()=>{});
        subidas++;
        return {...x,revision,pendiente:undefined};
    }
    const porId=new Map(locales.map(x=>[x.id,x]));
    for (const id of new Set([...porId.keys(),...remotas.keys()])) {
        comprobar();
        const x=porId.get(id),r=remotas.get(id);
        try {
            let nueva, copia;
            if (!x || (x.revision && !x.pendiente)) {
                if (!r || x?.revision===r.revision) continue;
                nueva=await descargar(r); recibidas++;
            } else if (r && (r.revision===x.pendiente || (x.eliminada && r.eliminada))) {
                nueva={...x,revision:r.revision,pendiente:undefined};
            } else if (!r || r.revision===x.revision) {
                nueva=await enviar(x,r);
            } else {
                // An offline edit must not replace another device's newer version.
                nueva=await descargar(r);
                if (!x.eliminada && (x.imagen || x.archivo || x.titulo!==r.titulo || x.texto!==r.texto)) {
                    const clave=x.pendiente||crypto.randomUUID();
                    const duplicada={...x,id:clave,revision:undefined,pendiente:clave,titulo:x.titulo+' (copia)'};
                    copia=remotas.has(clave)?await descargar(remotas.get(clave)):await enviar(duplicada,null);
                    conflictos++;
                } else if (x.eliminada && !r.eliminada) conflictos++;
            }
            comprobar();
            await aplicar(id,x,nueva,copia);
        } catch { errores++; }
    }
    return {errores,conflictos,subidas,recibidas};
}

