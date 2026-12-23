// Continuidad del adjunto de hoy al recargar la misma página. La clave
// pertenece a la entrada del navegador y la copia cifrada a la pestaña.
// No guardar el archivo, su nombre, contactos ni decisiones de incorporación.
(function(root){
    "use strict";
    const nombre="haiku.cloudbeds.recarga.v1";
    const dia=new Intl.DateTimeFormat("sv-SE",{timeZone:"America/Santiago"});
    const hoy=ms=>Number.isSafeInteger(ms)&&ms>0&&ms<=Date.now()&&dia.format(ms)===dia.format(Date.now());
    async function vinculo(cliente,autor,pagos){
        const {data,error}=await cliente.auth.getSession();
        const s=data?.session,login=s?.session_id||s?.user?.last_sign_in_at;
        if(error||!login||s.user?.id!==autor||s.expires_at&&s.expires_at*1000<=Date.now())throw Error("Sesión diferente");
        return new root.TextEncoder().encode(JSON.stringify([nombre,autor,login,pagos,
            root.haikuTienePermiso?.("reservas.editar")===true,dia.format(Date.now())]));
    }
    const campos=["tipo","id","titular","entrada","salida","estado","noches","personas","cabana","cabanas",
        "cantidadCabanas","multiple","fullDay","resumenReservas","desdeListado","soloLectura","canal","cobraHotel",
        "conflicto","repetida","identidadCompartida"];
    const importes=["total","pagado","saldo","devolucion","habitacionesNeto"];
    function proyectar(ref){
        const incluir=ref.pagos?campos.concat(importes):campos;
        const filas=ref.documentos[0].filas.map(f=>({
            ...Object.fromEntries(incluir.map(k=>[k,f[k]])),
            pdfCanal:{emitido:f.pdfCanal.emitido,registro:f.pdfCanal.registro},
            origenes:f.origenes.map(({pagina,fila})=>({pagina,fila,archivo:"PDF de hoy"}))
        }));
        const c=ref.comparacion;
        const comparacion=c&&{desde:c.desde,cambios:c.cambios.filter(x=>!ref.aplicadas?.has(x.indice))
            .map(({indice,estadoAnterior,pago})=>({indice,estadoAnterior,...(ref.pagos&&pago>0?{pago}:{})}))};
        return {filas,comparacion,emision:ref.emision,soloLocal:ref.soloLocal===true};
    }
    let version=0;
    function limpiar(){
        version++;
        try{root.sessionStorage.removeItem(nombre);}catch(_){}
        try{
            if(!root.history.state?.[nombre])return;
            const estado={...root.history.state};
            delete estado[nombre];
            root.history.replaceState(estado,"");
        }catch(_){}
    }
    function base64(buffer){
        const bytes=new Uint8Array(buffer);
        let s="";
        for(let i=0;i<bytes.length;i+=8192)s+=String.fromCharCode(...bytes.subarray(i,i+8192));
        return root.btoa(s);
    }
    async function guardar(cliente,ref,vigente){
        limpiar();
        const inicio=version;
        try{
            const estado=root.history.state,filas=ref?.documentos?.[0]?.filas;
            if(!vigente()||!ref?.autor||!hoy(ref.emision)||ref.documentos.length!==1||
                !filas?.length||filas.length>500||estado!=null&&Object.getPrototypeOf(estado)!==Object.prototype||
                !filas.every(f=>f.soloLectura&&f.resumenReservas&&f.pdfCanal?.emitido===ref.emision&&f.origenes?.length===2))return;
            const bytes=new root.TextEncoder().encode(JSON.stringify(proyectar(ref)));
            if(bytes.length>1024*1024)return;
            const llave=await root.crypto.subtle.generateKey({name:"AES-GCM",length:256},false,["encrypt","decrypt"]);
            const iv=root.crypto.getRandomValues(new Uint8Array(12));
            const additionalData=await vinculo(cliente,ref.autor,ref.pagos);
            const cifrado=await root.crypto.subtle.encrypt({name:"AES-GCM",iv,additionalData},llave,bytes);
            if(inicio!==version||!vigente()||!hoy(ref.emision))return;
            root.history.replaceState({...root.history.state,[nombre]:{llave,iv}},"");
            root.sessionStorage.setItem(nombre,base64(cifrado));
        }catch(_){if(inicio===version)limpiar();}
    }
    async function recuperar(cliente,autor,pagos){
        const inicio=version;
        try{
            const datos=root.sessionStorage.getItem(nombre),estado=root.history.state?.[nombre];
            if(!datos&&!estado)return;
            if(!datos||datos.length>1500000||!autor||!estado?.llave||estado.llave.extractable||
                root.performance.getEntriesByType("navigation")[0]?.type!=="reload")return limpiar();
            const cifrado=Uint8Array.from(root.atob(datos),c=>c.charCodeAt(0));
            const additionalData=await vinculo(cliente,autor,pagos);
            const bytes=await root.crypto.subtle.decrypt({name:"AES-GCM",iv:estado.iv,additionalData},estado.llave,cifrado);
            if(inicio!==version)return;
            const {emision,filas,comparacion,soloLocal}=JSON.parse(new root.TextDecoder().decode(bytes));
            if(!hoy(emision)||!filas?.length||filas.length>500||
                !filas.every(f=>f.soloLectura&&f.resumenReservas&&f.pdfCanal?.emitido===emision&&f.origenes?.length===2)||
                comparacion&&(!hoy(comparacion.desde)||comparacion.desde>=emision||
                    !comparacion.cambios.every(c=>Number.isInteger(c.indice)&&filas[c.indice])))return limpiar();
            return {autor,pagos,emision,documentos:[{filas}],comparacion,soloLocal};
        }catch(_){if(inicio===version)limpiar();}
    }
    root.HAIKU_CLOUDBEDS_SESION_V1=Object.freeze({guardar,recuperar,limpiar});
})(window);
