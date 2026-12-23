// Pendientes del Libro. El historial se guarda junto a la copia local.
// El intercambio de referencias de la cuenta no incorpora reservas ni solicita Drive.
(function(root){
    'use strict';
    function instalar(w){
        const api=()=>w.HAIKU_ASISTENTE_LIBRO_ACTUALIZACION_V1;
        const burbuja=()=>w.HAIKU_ASISTENTE_LIBRO_AUTO_V1;
        const enviarLectura=lectura=>burbuja()?.lectura?.(lectura);
        const libro=()=>w.HAIKU_LIBRO_RESERVA_V1;
        const doc=w.document;
        let revision=0,programada,modelo,ultima,cuenta,desconectada=false,verificacion=false;
        let ultimaVista=0,leyendo;
        const permitido=()=>!desconectada&&!verificacion&&api()?.permisoMemoria?.()&&libro()?.estado?.().cargado;
        const abierta=()=>Boolean(doc.getElementById('haku-memoria'));
        const avisar=nombre=>w.dispatchEvent(new w.CustomEvent(nombre));
        const vista=w.HAIKU_LIBRO_MEMORIA_VISTA_V1.crear({
            abrir:()=>revisar(true),
            previsualizar(claves){
                const aviso=modelo?.seleccionar(claves);
                if(!aviso){void revisar();return false;}
                const abierto=burbuja()?.previsualizar(aviso);
                if(!abierto)w.haikuMostrarToast?.('Termina primero la revisión abierta en Haku.');
                return abierto===true;
            },
            async informe(){
                if(modelo&&await modelo.verInforme())return true;
                void revisar();
                return false;
            }
        });
        function publicar(datos){
            if(modelo===datos)return;
            modelo=datos;
            // El aviso consulta los recuentos vigentes sin compartir fichas ni iniciar otra lectura.
            avisar('haiku:memoria-disponible');
        }
        function invalidar(){
            revision++;
            w.clearTimeout(programada);programada=undefined;
            publicar(null);ultima=null;
        }
        function cancelar(){
            invalidar();
            vista.estado({estado:'oculto'});
        }
        function reciente(){
            const estado=libro().estado();
            return modelo&&ultima?.g===estado.generacion&&ultima.version===estado.version&&
                ultima.dia===w.HAIKU_LIBRO_DIFERENCIAS_V1.hoyChile()&&Date.now()-ultimaVista<8000;
        }
        // Invocar Bubble no simula un cambio del Libro ni descarga otra copia.
        async function consultar(forzar,visible){
            const id=cuenta;
            const vigente=()=>visible()&&id&&id===cuenta&&id===w.haikuSesion?.auth?.id&&api()?.permisoMemoria?.();
            if(!vigente()){if(visible())salir();return;}
            if(w.navigator?.onLine===false){enviarLectura({estado:'error'});return;}
            verificacion=false;
            try{
                if(!libro().estado().cargado)await libro().listo();
                if(!vigente())return;
                if(!libro().estado().cargado){enviarLectura({estado:'sinLibro'});return;}
                // Una comprobación en curso actualizará también esta burbuja.
                if(leyendo===revision)return;
                if(!forzar&&reciente()){enviarLectura({estado:'listo',datos:modelo});return;}
                await revisar();
            }catch(_){
                if(vigente())enviarLectura({estado:'error'});
            }
        }
        function cambioLibro(){
            // Al sustituir la copia se invalidan las filas en el acto. La vista
            // solicitada puede esperar la nueva lectura sin conservar datos.
            if(!abierta()||!cuenta||cuenta!==w.haikuSesion?.auth?.id||!api()?.permisoMemoria?.()){
                cancelar();return;
            }
            invalidar();
            vista.estado({estado:'revisando'});
        }
        async function revisar(abrir=false){
            w.clearTimeout(programada);programada=undefined;
            if(!permitido()){cancelar();return;}
            const id=++revision,lector=libro(),usuario=w.haikuSesion.auth.id,{generacion:g,version}=lector.estado();
            leyendo=id;
            const vigente=()=>revision===id&&permitido()&&libro()===lector&&lector.estado().generacion===g&&
                lector.estado().version===version&&usuario===w.haikuSesion?.auth?.id;
            // Mantener la última lectura visible al recuperar el foco. El aviso
            // comprueba el lote antes de habilitar de nuevo la incorporación.
            const discreta=!abrir&&!abierta()&&modelo&&ultima?.g===g&&ultima.version===version;
            if(!discreta)publicar(null);
            enviarLectura({estado:'revisando'});
            // La lista se abre al pulsar. Una actualización posterior puede
            // sustituir esta consulta, pero no la decisión de abrir o volver.
            if(!discreta)vista.estado({estado:'revisando',abrir});
            try{
                if(w.navigator?.onLine===false)throw Error('Sin conexión');
                const datos=await api().obtenerMemoria(vigente);
                if(!vigente())return;
                publicar(datos);
                ultima={g,version,dia:w.HAIKU_LIBRO_DIFERENCIAS_V1.hoyChile()};
                ultimaVista=Date.now();
                const total=datos.listos.length+datos.revisar.length;
                const limitada=datos.sincronizacion&&datos.sincronizacion.estado!=='cuenta';
                vista.estado({estado:'listo',total,incompleto:datos.incompleto||limitada});
                enviarLectura({estado:'listo',datos});
                if(abierta())vista.mostrar(datos);
            }catch(error){
                if(vigente()){
                    publicar(null);ultima=null;
                    vista.estado({estado:'error',copiaObsoleta:error?.lecturaCambiada===true});
                    enviarLectura({estado:'error',copiaObsoleta:error?.lecturaCambiada===true});
                }
            }finally{
                if(leyendo===id)leyendo=undefined;
                if(id===revision&&!vigente())cancelar();
            }
        }
        function programar(espera=850){
            if(!permitido())return;
            w.clearTimeout(programada);
            programada=w.setTimeout(()=>{void revisar();},espera);
        }
        function actualizar(opciones){
            if(!permitido())return;
            // Los guardados en lote pueden producir varias confirmaciones.
            // Invalidar de inmediato y agrupar la comprobación en una lectura.
            invalidar();
            enviarLectura({estado:'revisando'});
            avisar(opciones?.informeCloudbeds?'haiku:memoria-informe':'haiku:memoria-actualizada');
            vista.estado({estado:'revisando'});
            programar(450);
        }
        function alVolver(){
            if(!permitido()||leyendo===revision||doc.visibilityState==='hidden'||programada!==undefined)return;
            const cambio=ultima?.g!==libro().estado().generacion||ultima?.dia!==w.HAIKU_LIBRO_DIFERENCIAS_V1?.hoyChile?.();
            // Otra pestaña o PC puede haber guardado mientras trabajábamos fuera.
            // No desmontar una selección en curso al recuperar el foco.
            if(cambio||(!abierta()&&Date.now()-ultimaVista>8000))programar(260);
        }
        function salir(){
            desconectada=true;cuenta=null;
            vista.lanzador?.(false);
            cancelar();avisar('haiku:memoria-fin-sesion');
        }
        function sesion(){
            const id=w.haikuSesion?.auth?.id;
            if(!id){if(cuenta)salir();return;}
            if(cuenta&&cuenta!==id)salir();
            cuenta=id;desconectada=false;
            const acceso=Boolean(api()?.permisoMemoria?.());
            vista.lanzador?.(acceso);
            if(!acceso){
                cancelar();
                if(burbuja()?.consultandoMemoria?.())avisar('haiku:memoria-fin-sesion');
                return;
            }
            const turno=revision;
            Promise.resolve(libro().listo()).then(()=>{
                if(turno===revision&&cuenta===id)alVolver();
            }).catch(()=>{if(turno===revision)cancelar();});
        }
        w.addEventListener('haiku:auth-ready',sesion);
        w.haikuSupabase?.auth?.onAuthStateChange?.(evento=>{if(evento==='SIGNED_OUT')salir();});
        w.addEventListener('haiku:libro-cambio',cambioLibro);
        w.addEventListener('haiku:libro-vista-actualizada',({detail})=>{
            const consultando=burbuja()?.consultandoMemoria?.();
            verificacion=detail?.soloVerificacion===true&&!w.HAIKU_ASISTENTE?.abierta?.()&&!consultando;
            if(!detail?.cargado&&consultando)enviarLectura({estado:'sinLibro'});
            if(!detail?.cargado||verificacion){cancelar();return;}
            if(detail.soloVerificacion&&consultando&&
                (leyendo===revision||reciente()))return;
            programar(detail?.restaurado?900:1250);
        });
        w.addEventListener('haiku:libro-incorporado',actualizar);
        w.addEventListener('haiku:panel-estado',({detail})=>{
            if(!detail?.abierto)return;
            // Una verificación silenciosa no deja el acceso oculto cuando
            // recepción vuelve a pedir Haku y Drive conserva la misma versión.
            verificacion=false;
            alVolver();
        });
        doc.addEventListener('visibilitychange',alVolver);
        w.addEventListener('focus',alVolver);
        w.addEventListener('pageshow',alVolver);
        w.addEventListener('offline',()=>{
            if(!permitido())return;
            invalidar();
            enviarLectura({estado:'error'});
            avisar('haiku:memoria-actualizada');
            vista.estado({estado:'error'});
        });
        w.addEventListener('online',()=>programar(350));
        w.addEventListener('load',sesion,{once:true});
        if(doc.readyState==='complete')sesion();
        return Object.freeze({actualizar,consultar,
            anteriores:aviso=>permitido()?modelo?.anteriores?.(aviso)??null:null,
            abrir(){
                if(!permitido()||!w.HAIKU_ASISTENTE?.abrir)return false;
                w.HAIKU_ASISTENTE.abrir();
                void revisar(true);
                return true;
            }
        });
    }
    if(typeof module!=='undefined')module.exports={instalar};
    if(root.document)root.HAIKU_LIBRO_MEMORIA_V1=instalar(root);
})(typeof window!=='undefined'?window:globalThis);
