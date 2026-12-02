const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright");

const repo = path.resolve(__dirname, "..");
const origin = "https://haiku-fichas-cajon.test";
const scripts = new Set([
    "haiku-vista-dividida-v1", "haiku-cereza-nav-v1", "haiku-tema-v1",
    "app", "calendario", "haiku-mapa-v1",
].map(name => "js/" + name + ".js"));
const types = {
    ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml",
    ".woff2": "font/woff2", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp",
};
const location = {latitude:-33.6974,longitude:-70.3348,accuracy:25};
const withinView = ([x, y, width, height], [px, py]) =>
    px >= x && px <= x + width && py >= y && py <= y + height;

async function run(browser, {width, height, dark, phone}) {
    const context = await browser.newContext({
        viewport: {width,height}, isMobile: phone, hasTouch: phone, reducedMotion: "reduce",
        geolocation: location, permissions: ["geolocation","clipboard-read","clipboard-write"],
    });
    try {
        await context.addInitScript(() => {
            if (window.top !== window) return;
            window.haikuSupabase = {
                auth: {onAuthStateChange() {}},
                async rpc(name) {
                    if (name !== "haiku_mapa_dia_v1") throw new Error("Consulta inesperada: " + name);
                    return {data:{fecha:"2026-12-01",permisos:{},cabanas:[],elementos:[],personas:[],agenda:[]}};
                },
            };
            window.cargarAbonosPagos = () => {};
            window.cargarSaldosCheckin = () => {};
            window.cargarCabanasDia = () => {};
        });
        await context.route("**/*", route => {
            const url = new URL(route.request().url());
            if (url.hostname === "cdn.jsdelivr.net") {
                return route.fulfill({contentType:"text/javascript",body:"window.supabase={createClient:()=>({})}"});
            }
            if (url.origin !== origin) return route.abort();
            const name = url.pathname.slice(1);
            if (name.startsWith("js/") && name.endsWith(".js") && !scripts.has(name)) {
                return route.fulfill({contentType:"text/javascript",body:""});
            }
            const file = path.resolve(repo,name);
            if (!file.startsWith(repo + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return route.abort();
            return route.fulfill({contentType:types[path.extname(file)],body:fs.readFileSync(file)});
        });
        const page = await context.newPage();
        page.setDefaultTimeout(6500);
        page.on("console", msg => { if(msg.type()==="error" && !msg.text().startsWith("Failed to load resource")) console.error(msg.text()); });
        const errors = [];
        page.on("pageerror", error => { errors.push(error.message); console.error("Error de página: "+error.message); });
        const prepareMapSession = async () => {
            await page.waitForFunction(() => window.HAIKU_VISTA_DIVIDIDA_V1);
            await page.evaluate(dark => {
                const root = document.documentElement;
                root.dataset.haikuTema = dark ? "oscuro" : "claro";
                root.classList.remove("haiku-privacidad-arranque");
                window.haikuSesion = {auth:{id:"prueba-cajon"}};
                window.haikuTienePermiso = permission => permission === "cabanas.ver";
                window.dispatchEvent(new CustomEvent("haiku:auth-ready",{detail:window.haikuSesion}));
            },dark);
        };
        await page.goto(origin + "/panel.html");
        await prepareMapSession();
        await page.getByRole("button",{name:"Mapas",exact:true}).click();
        const haikuTab = page.getByRole("button",{name:"Mapa Haiku",exact:true});
        const cajonTab = page.getByRole("button",{name:"Mapa Cajón",exact:true});
        await cajonTab.click();
        const recinto = page.locator("iframe[data-haiku-mapa-interno]");
        const iframe = page.locator("iframe[data-haiku-mapa-cajon]");
        const map = page.frameLocator("iframe[data-haiku-mapa-cajon]");
        const canvas = map.locator("#map");
        const search = map.locator("#search");
        const locality = map.locator("#locality");
        const results = map.locator("#results");
        const preview = map.locator("#place-preview");
        const details = map.locator("#place-details");
        const dialog = map.locator("#map-action-dialog");
        await map.locator(dark?'html[data-theme="dark"]':'html[data-theme="light"]').waitFor();
        assert(!String(await iframe.getAttribute("sandbox")).includes("allow-same-origin"));

        const scope = map.locator("#scope-title");
        const getView = () => canvas.locator("#geography").evaluate(svg => new Promise(resolve => {
            requestAnimationFrame(() => {
                const {x, y, width, height} = svg.viewBox.baseVal;
                resolve([x, y, width, height]);
            });
        }));
        await map.locator("#geography[viewBox]").waitFor();
        assert.equal(await locality.inputValue(), "el-melocoton");
        assert.equal(await scope.innerText(), "El Melocotón");
        const initial = await getView();
        assert(Math.abs(initial[0] + initial[2] / 2 - 528.3675) < 0.02);
        assert(Math.abs(initial[1] + initial[3] / 2 - 685.786) < 0.02);
        assert(initial[3] < 15);
        assert(withinView(initial, [528.16, 682.76]), "Estación ferroviaria en el encuadre inicial");
        assert(withinView(initial, [528.39, 683.81]), "Haiku en el encuadre inicial");
        await canvas.locator("#plus").click();
        assert((await getView())[3] < initial[3]);
        await canvas.locator("#fit").click();
        assert.deepEqual(await getView(), initial);
        assert.equal(await results.getByRole("button",{name:/Santuario Cascada de las Ánimas/}).count(), 0);

        if (!phone) {
            await search.fill("La Queña");
            await results.getByRole("button",{name:/^La Queña/}).click();
            const restaurant = canvas.getByRole("button",{name:"La Queña",exact:true});
            await restaurant.waitFor();
            const pinBounds = await restaurant.boundingBox();
            const x = Math.round(pinBounds.x + pinBounds.width / 2);
            const y = Math.round(pinBounds.y + pinBounds.height / 2);
            const beforeDrag = await getView();
            await page.mouse.move(x - 100,y - 90);
            await page.mouse.down();
            await page.mouse.move(x + 125,y + 130,{steps:8});
            await page.mouse.up();
            assert.notDeepEqual(await getView(),beforeDrag,"Arrastrar debe desplazar el mapa");
            await restaurant.hover();
            await preview.getByRole("heading",{name:"La Queña"}).waitFor({state:"visible"});
            const selectedText = await canvas.evaluate(node => node.ownerDocument.getSelection().toString());
            assert.equal(selectedText,"","Arrastrar y pasar el mouse sobre un ícono no debe seleccionar la ficha");
            await search.clear();
        }

        await map.locator("#sectors").getByRole("button",{name:"San Alfonso",exact:true}).click();
        assert.equal(await locality.inputValue(), "san-alfonso");
        assert.equal(await scope.innerText(), "San Alfonso");
        const alfonso = await getView();
        assert(!withinView(alfonso, [528.16, 682.76]));
        await results.getByRole("button",{name:/Santuario Cascada de las Ánimas/}).click();
        const destination = await details.getByRole("link",{name:"Abrir en Google Maps"}).getAttribute("href");
        assert.equal(new URL(destination).searchParams.get("query"), "-33.731262,-70.315112");
        await results.getByRole("button",{name:/Centro de Ecoturismo Cascada de las Ánimas/}).click();
        const arrival = await details.getByRole("link",{name:"Abrir en Google Maps"}).getAttribute("href");
        assert.equal(new URL(arrival).searchParams.get("query"), "-33.731262,-70.315112");
        await locality.selectOption("el-melocoton");
        assert.deepEqual(await getView(), initial);
        await search.fill("Museo Ferrocarril a El Volcán");
        await results.getByRole("button",{name:/Estación El Melocotón/}).click();
        assert.equal(await results.getByRole("button",{name:/^Museo Ferrocarril/}).count(), 0);
        const cover = details.getByRole("link",{name:"Ver foto completa de Estación El Melocotón"});
        const image = cover.getByRole("img",{name:"Estación ferroviaria de El Melocotón"});
        await image.waitFor();
        assert(await image.evaluate(img => img.naturalWidth > 0 && img.clientHeight > 50));
        await details.getByRole("link",{name:/Carlos Teixidor Cadenas/}).waitFor();
        await search.clear();

        assert.equal(await details.locator(".place-menu").count(), 0);
        await results.getByRole("button",{name:/^Route G25/}).click();
        const menu = details.locator("details.place-menu");
        const summary = menu.locator("summary");
        const restaurantCarta = menu.getByRole("link",{name:"Carta del restaurante"});
        const copy = details.getByRole("button",{name:"Copiar para WhatsApp"});
        assert.equal(await restaurantCarta.isVisible(), false);
        await copy.click();
        await map.getByRole("status").filter({hasText:"Copiado para WhatsApp"}).waitFor();
        await page.waitForFunction(async () => (await navigator.clipboard.readText()).startsWith("*Route G25*"));
        const originalCopy = await page.evaluate(() => navigator.clipboard.readText());
        if (phone) await summary.tap();
        else await summary.hover();
        await restaurantCarta.waitFor();
        await menu.getByRole("heading",{name:"Platos de fondo"}).waitFor();
        await menu.getByText("Reineta a la plancha",{exact:true}).waitFor();
        assert.equal(await restaurantCarta.getAttribute("href"), "https://www.routeg25restaurant.cl/restaurant");
        await copy.click();
        await map.getByRole("status").filter({hasText:"Copiado para WhatsApp"}).waitFor();
        assert.equal(await page.evaluate(() => navigator.clipboard.readText()), originalCopy);
        assert(!originalCopy.includes("routeg25restaurant.cl") && !originalCopy.includes("Menú / carta"));
        if (phone) await summary.tap();
        else await details.getByRole("heading",{name:"Route G25"}).hover();
        assert.equal(await restaurantCarta.isVisible(), false);
        await results.getByRole("button",{name:/^Restaurante Bacco/}).click();
        if (phone) await summary.tap();
        else await summary.hover();
        await menu.getByText("Sin carta pública verificada.").waitFor();

        const additions = [
            ["el-melocoton", "Route G25", "Camino al Volcán 28700", "-33.706732,-70.333212"],
            ["san-alfonso", "Refugio Animal Cascada", "Camino al Volcán 31087", "-33.731262,-70.315112"],
            ["san-gabriel", "Cabalgatas Inti", "Camino al Volcán 41550", "-33.782190,-70.239757"],
            ["san-jose-de-maipo", "Adicción del Maipo", "Camino al Volcán 19880", "-33.641483,-70.353335"],
        ];
        for (const [town, name, address, coordinates] of additions) {
            await locality.selectOption(town);
            await results.getByRole("button",{name:new RegExp("^" + name)}).click();
            await details.getByText(address,{exact:false}).first().waitFor();
            const link = await details.getByRole("link",{name:"Abrir en Google Maps"}).getAttribute("href");
            assert.equal(new URL(link).searchParams.get("query"),coordinates);
        }
        await results.getByRole("button",{name:/^Paseo Artesanal Inmaculada/}).click();
        await details.getByText(/Marcador en la localidad/).waitFor();
        const fairLink = await details.getByRole("link",{name:"Abrir en Google Maps"}).getAttribute("href");
        assert.match(new URL(fairLink).searchParams.get("query"),/Inmaculada 120/);

        await search.fill("El Montañés");
        await results.getByRole("button",{name:/^Paladino Restaurant/}).click();
        await details.getByText("+56 9 9234 3879",{exact:true}).waitFor();
        if (phone) await summary.tap();
        else await summary.hover();
        await menu.getByRole("heading",{name:"Entradas",exact:true}).waitFor();
        await menu.getByText("Pastel de choclo",{exact:true}).waitFor();
        await menu.getByRole("heading",{name:"Postres",exact:true}).waitFor();
        await menu.getByRole("link",{name:"Carta del restaurante (PDF)",exact:true}).waitFor();
        await search.clear();

        if (dark === phone) {
            const mapTowns = await map.locator("#atlas-data").evaluate(script => JSON.parse(script.textContent).towns);
            for (const town of mapTowns) {
                await locality.selectOption(town.id);
                assert.equal(await scope.innerText(), town.name);
                assert(withinView(await getView(), town.xy), "Encuadre fuera de " + town.name);
            }
        }

        await locality.selectOption("la-obra");
        const pin = canvas.locator(".place-pin[data-place='la-obra-arrebol']");
        const markerNames = canvas.locator("#map-labels").getByText(/^Arrebol(?: Restobar)?$/);
        await pin.waitFor({state:"visible"});
        assert.equal(await markerNames.count(), 0);
        await preview.waitFor({state:"hidden"});
        if (phone) await pin.tap();
        else {
            await pin.hover();
            await preview.getByRole("heading",{name:"Arrebol Restobar"}).waitFor({state:"visible"});
            await search.hover();
            await preview.waitFor({state:"hidden"});
            await pin.hover();
        }
        await preview.getByRole("heading",{name:"Arrebol Restobar"}).waitFor({state:"visible"});
        await preview.getByText("pizzas de masa madre").first().waitFor();
        await preview.getByText("+56 9 4223 4130").first().waitFor();
        await preview.getByText("Mar 18:00–22:00").first().waitFor();
        const quickMenu = preview.locator(".place-menu");
        const quickSummary = quickMenu.locator("summary");
        const quickCarta = quickMenu.getByRole("link",{name:"Carta publicada por terceros"});
        assert.equal(await quickCarta.isVisible(),false);
        if (phone) await quickSummary.tap();
        else await quickSummary.hover();
        await quickCarta.waitFor();
        await quickMenu.getByRole("heading",{name:"Cafetería",exact:true}).waitFor();
        assert(await preview.evaluate(card => {
            const bounds = card.getBoundingClientRect();
            const actions = card.querySelector(".detail-actions").getBoundingClientRect();
            const info = card.querySelector(".place-preview-body").getBoundingClientRect();
            const phone = card.querySelector('a[href^="tel:"]').getBoundingClientRect();
            return actions.bottom < bounds.bottom && actions.right < bounds.right && phone.bottom <= info.bottom;
        }));
        await preview.getByRole("button",{name:"Copiar para WhatsApp"}).click();
        await map.getByRole("status").filter({hasText:"Copiado para WhatsApp"}).waitFor({state:"visible"});
        await page.waitForFunction(async () => (await navigator.clipboard.readText()).startsWith("*Arrebol Restobar*"));
        const copied = await page.evaluate(() => navigator.clipboard.readText());
        assert.match(copied,/^\*Arrebol Restobar\*\n\nCafetería y pizzería · La Obra\n\n/);
        assert.match(copied,/📍 Dirección: Camino al Volcán 164\n🕒 Horario: .*\n📞 Teléfono: \+56 9 4223 4130/);
        assert.match(copied,/https:\/\/www\.google\.com\/maps\/search\/\?api=1&query=/);
        assert(!copied.includes("origin="));
        assert(!copied.includes("restaurantguru.com") && !copied.includes("Menú / carta"));
        if (phone) await quickSummary.tap();
        else await preview.getByRole("heading",{name:"Arrebol Restobar"}).hover();
        assert.equal(await quickCarta.isVisible(),false);
        if (!dark && !phone) {
            await page.evaluate(() => Object.defineProperty(navigator.clipboard,"writeText",{
                configurable:true,
                value:() => Promise.reject(new DOMException("Permiso denegado","NotAllowedError")),
            }));
            await preview.getByRole("button",{name:"Copiar para WhatsApp"}).click();
            const text = dialog.getByRole("textbox",{name:"Texto para WhatsApp"});
            await text.waitFor({state:"visible"});
            assert.equal(await text.inputValue(),copied);
            await dialog.getByRole("button",{name:"Cerrar",exact:true}).click();
            await dialog.waitFor({state:"hidden"});
            await page.evaluate(() => Reflect.deleteProperty(navigator.clipboard,"writeText"));
            await pin.hover();
        }

        await preview.getByRole("button",{name:"Cómo llegar"}).click();
        await dialog.waitFor({state:"visible"});
        assert.equal(await dialog.getByRole("link",{name:"Abrir ruta en Google Maps"}).count(),0);
        await dialog.getByRole("button",{name:"Usar mi ubicación"}).click();
        await dialog.getByText("Ubicación detectada").first().waitFor();
        const route = dialog.getByRole("link",{name:"Abrir ruta en Google Maps"});
        const url = new URL(await route.getAttribute("href"));
        assert.equal(url.pathname,"/maps/dir/");
        assert.equal(url.searchParams.get("origin"),"-33.697400,-70.334800");
        assert.equal(url.searchParams.get("destination"),"-33.594296,-70.489960");
        await dialog.getByRole("button",{name:"Marcar en el mapa"}).click();
        await map.locator("#location-pick").waitFor({state:"visible"});
        await canvas.click({position:{x:110,y:135}});
        await dialog.getByText("Ubicación marcada en el mapa").first().waitFor();
        assert.notEqual(new URL(await route.getAttribute("href")).searchParams.get("origin"),url.searchParams.get("origin"));
        if (!dark && !phone) {
            const manualRoute = await route.getAttribute("href");
            await page.evaluate(() => Object.defineProperty(navigator.geolocation,"getCurrentPosition",{
                configurable:true,
                value:(_position, denied) => denied({code:1,message:"Permiso denegado"}),
            }));
            await dialog.getByRole("button",{name:"Usar mi ubicación"}).click();
            await dialog.getByText("No se pudo obtener tu ubicación",{exact:false}).waitFor();
            assert.equal(await route.getAttribute("href"),manualRoute);
            await page.evaluate(() => Reflect.deleteProperty(navigator.geolocation,"getCurrentPosition"));
        }
        await dialog.getByRole("button",{name:"Cerrar",exact:true}).click();
        await dialog.waitFor({state:"hidden"});
        await canvas.getByRole("img",{name:"Tu ubicación"}).waitFor({state:"visible"});

        const myLocation = map.getByRole("button",{name:"Mi ubicación",exact:true});
        const distances = results.locator(".result-distance");
        await search.fill("Cafetería");
        assert.equal(await results.locator("button").count(),15);
        await myLocation.click();
        await dialog.getByRole("heading",{name:"Mi ubicación"}).waitFor();
        await dialog.getByRole("button",{name:"Usar mi ubicación"}).click();
        await dialog.getByText("Ubicación detectada",{exact:true}).waitFor();
        await dialog.getByRole("button",{name:"Cerrar",exact:true}).click();
        assert.equal(await map.locator("#results-title").innerText(),"Resultados por cercanía");
        assert.match(await results.locator("button").first().innerText(),/Route G25[\s\S]*El Melocotón[\s\S]*km/);
        const gpsDistances = (await distances.allTextContents()).map(text =>
            Number(text.replace("≈ ","").replace(" km","").replace(",",".")));
        assert.equal(gpsDistances.length,15);
        assert.deepEqual(gpsDistances,gpsDistances.slice().sort((a,b)=>a-b));
        await myLocation.click();
        await dialog.getByRole("button",{name:"Marcar en el mapa"}).click();
        await map.locator("#location-center").click();
        await dialog.getByText("Ubicación marcada en el mapa",{exact:true}).waitFor();
        assert.notDeepEqual((await distances.allTextContents()).map(text =>
            Number(text.replace("≈ ","").replace(" km","").replace(",","."))),gpsDistances);
        await dialog.getByRole("button",{name:"Quitar ubicación"}).click();
        await dialog.getByRole("button",{name:"Cerrar",exact:true}).click();
        assert.equal(await distances.count(),0);
        for (const [query,count] of [["Carne",11],["Asado",6],["Comida peruana",2]]) {
            await search.fill(query);
            assert.equal(await results.locator("button").count(),count,query);
        }
        await results.getByRole("button",{name:/Cajón Peruano/}).waitFor({state:"visible"});

        await search.fill("Comida chilena");
        await results.getByRole("button",{name:/La Queña/}).waitFor({state:"visible"});
        await results.getByRole("button",{name:/^Entre Pisco y Pebre/}).waitFor({state:"visible"});
        const chileanFoodCount = await results.locator("button").count();
        await results.getByRole("button",{name:/La Queña/}).click();
        await details.getByRole("heading",{name:"La Queña",exact:true}).waitFor({state:"visible"});
        assert.equal(await search.inputValue(),"Comida chilena");
        await details.getByRole("button",{name:"Anterior",exact:true}).click();
        assert.equal(await search.inputValue(),"Comida chilena");
        assert.equal(await results.locator("button").count(),chileanFoodCount);
        await details.getByRole("button",{name:"Siguiente",exact:true}).click();
        await details.getByRole("heading",{name:"La Queña",exact:true}).waitFor({state:"visible"});
        await locality.selectOption("el-melocoton");
        assert.equal(await search.inputValue(),"Comida chilena");
        assert.equal(await results.locator("button").count(),chileanFoodCount);

        await search.fill("el melocoton");
        await map.locator("#area-results").getByRole("button",{name:/El Melocotón/}).click();
        assert.equal(await search.inputValue(),"el melocoton");
        assert.equal(await locality.inputValue(),"el-melocoton");
        await search.fill("estación el melocotón");
        await results.getByRole("button",{name:/Estación El Melocotón/}).click();
        await details.getByRole("img",{name:"Estación ferroviaria de El Melocotón"}).waitFor({state:"visible"});
        await details.getByRole("link",{name:/CC BY-SA 4.0/}).waitFor({state:"visible"});

        await search.fill("");
        await locality.selectOption("");
        await map.locator("#filters button[data-cat='sendero']").click();
        assert.equal(await map.locator("#results-title").innerText(),"Senderos del Cajón");
        await results.getByRole("button",{name:/Mirador Natural de Cóndores.*Cerrado/}).click();
        await details.getByRole("link",{name:"Consultar estado oficial"}).waitFor();
        assert.equal(await details.getByRole("button",{name:"Cómo llegar"}).count(),0);
        await map.locator("#layers").click();
        await map.locator("#trail-layer").check();
        assert.equal(await map.locator("#layer-routes li").count(),17);
        await map.locator("#layer-routes").getByRole("button",{name:/Laguna de Morales.*Cerrado/}).click();
        await details.getByRole("heading",{name:/Laguna de Morales/}).waitFor({state:"visible"});
        assert.match(await details.locator(".trail-detail-distance").innerText(),/km/);
        await details.getByText("CONAF habilita el sendero solo hasta Panimávida",{exact:false}).waitFor();
        assert.equal(await details.getByRole("button",{name:"Cómo llegar"}).count(),0);
        assert.equal(await details.getByRole("button",{name:"Copiar para WhatsApp"}).count(),0);
        await map.locator(".trail-geography [data-trail='laguna-morales'].selected").waitFor();
        assert(await map.locator("html").evaluate(root => root.scrollWidth === window.innerWidth));
        if (!dark && !phone) {
            const sources = map.locator("#source-dialog");
            await map.locator("#sources").click();
            await sources.waitFor({state:"visible"});
            await sources.getByRole("button",{name:"Cerrar",exact:true}).click();
            await sources.waitFor({state:"hidden"});
        }

        for (const ignoreCache of phone ? [false] : [false,true]) {
            if (ignoreCache) {
                const session = await context.newCDPSession(page);
                await Promise.all([
                    page.waitForEvent("load"),
                    session.send("Page.reload", {ignoreCache:true}),
                ]);
                await session.detach();
            } else {
                await page.reload();
            }
            await prepareMapSession();
            assert.equal(await cajonTab.getAttribute("aria-pressed"), "true",
                ignoreCache ? "Mapa Cajón permanece después de Ctrl+F5" : "Mapa Cajón permanece después de F5");
            await map.locator("#geography[viewBox]").waitFor();
            assert.equal(await recinto.count(), 0);
        }
        await haikuTab.click();
        await page.reload();
        await prepareMapSession();
        assert.equal(await haikuTab.getAttribute("aria-pressed"), "true");
        await recinto.waitFor({state:"visible"});
        assert.equal(await iframe.count(), 0);

        assert.deepEqual(errors,[]);
        console.log(width + " px",dark?"oscuro":"claro","localidades, fichas, rutas y recarga de mapas OK");
    } finally {
        await context.close();
    }
}

(async () => {
    const browser = await chromium.launch({executablePath:process.env.HAKU_BROWSER_PATH});
    try {
        for (const dark of [false,true]) {
            await run(browser,{width:1440,height:900,dark,phone:false});
            await run(browser,{width:dark?320:390,height:820,dark,phone:true});
        }
    } finally {
        await browser.close();
    }
})().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
