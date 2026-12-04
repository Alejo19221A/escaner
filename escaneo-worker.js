// =====================================================================
// escaneo-worker.js – Segundo trabajador (2.13)
// Endereza, gira, aplica el filtro y comprime cada hoja EN PARALELO,
// para que la app no se trabe mientras escanea.
// Son las mismas funciones de app.js, adaptadas para trabajar sin pantalla
// (OffscreenCanvas). Todo pasa dentro del celular: nada sale a internet.
// =====================================================================
const DPI = 200;
const DPI_RECORTE = 300;
const CALIDADES = {
    maxima: { dpi: 300, jpg: 0.95 },
    alta: { dpi: 200, jpg: 0.9 },
    media: { dpi: 150, jpg: 0.85 },
    baja: { dpi: 100, jpg: 0.8 }
};
const FORMATOS = [
    { nombre: 'Carta', w: 216, h: 279 },
    { nombre: 'A4', w: 210, h: 297 },
    { nombre: 'Oficio', w: 216, h: 330 }
];

// ---------- Cargar OpenCV en este trabajador ----------
let cvListo = false;
try {
    importScripts('libs/opencv.js');
} catch (err) {
    postMessage({ tipo: 'error-inicio', mensaje: String((err && err.message) || err) });
}
function esperarCV() {
    const c = self.cv;
    if (c && c.Mat) { cvListo = true; postMessage({ tipo: 'listo' }); return; }
    if (c && !c._esperando && typeof c.then === 'function') {
        c._esperando = true;
        c.then(m => { if (m && m.Mat) self.cv = m; });
    }
    setTimeout(esperarCV, 200);
}
esperarCV();

// ---------- Ayudantes ----------
const distancia = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const lienzo = (w, h) => new OffscreenCanvas(Math.max(1, Math.round(w)), Math.max(1, Math.round(h)));
function liberar(c) { if (c) { c.width = 0; c.height = 0; } }

// En el trabajador no existen cv.imread / cv.imshow (necesitan la pantalla): se usan estas dos
function aMat(c) {
    return cv.matFromImageData(c.getContext('2d').getImageData(0, 0, c.width, c.height));
}
function deMat(mat, c) {
    let rgba = mat;
    if (mat.type() === cv.CV_8UC1) { rgba = new cv.Mat(); cv.cvtColor(mat, rgba, cv.COLOR_GRAY2RGBA); }
    if (c.width !== rgba.cols || c.height !== rgba.rows) { c.width = rgba.cols; c.height = rgba.rows; }
    c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(rgba.data), rgba.cols, rgba.rows), 0, 0);
    if (rgba !== mat) rgba.delete();
    return c;
}

function copiaReducida(origen, maxLado) {
    const esc = Math.min(1, maxLado / Math.max(origen.width, origen.height));
    const c = lienzo(origen.width * esc, origen.height * esc);
    const ctx = c.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(origen, 0, 0, c.width, c.height);
    return c;
}

function rotarCanvas(c, grados) {
    const deLado = grados % 180 !== 0;
    const r = lienzo(deLado ? c.height : c.width, deLado ? c.width : c.height);
    const ctx = r.getContext('2d');
    ctx.translate(r.width / 2, r.height / 2);
    ctx.rotate(grados * Math.PI / 180);
    ctx.drawImage(c, -c.width / 2, -c.height / 2);
    return r;
}

// ---------- Tamaño de hoja (igual que app.js) ----------
function formatoDePagina(ancho, alto) {
    const proporcion = Math.max(ancho, alto) / Math.min(ancho, alto);
    let mejor = null, diferencia = 0.035;
    for (const f of FORMATOS) {
        const d = Math.abs(proporcion - f.h / f.w) / (f.h / f.w);
        if (d < diferencia) { diferencia = d; mejor = f; }
    }
    if (!mejor) return { nombre: 'Proporcional', w: 210, h: 210 * alto / ancho };
    return alto >= ancho
        ? { nombre: mejor.nombre, w: mejor.w, h: mejor.h }
        : { nombre: mejor.nombre, w: mejor.h, h: mejor.w };
}

// ---------- Enderezar (a 300 DPI, igual que app.js 2.11.1) ----------
function enderezar(base, esquinas) {
    const [ai, ad, bd, bi] = esquinas;
    let ancho = Math.max(distancia(ai, ad), distancia(bi, bd));
    let alto = Math.max(distancia(ai, bi), distancia(ad, bd));
    if (ancho < 20 || alto < 20) return base;
    const f = formatoDePagina(ancho, alto);
    const maxLado = f.nombre === 'Proporcional' ? 3600 : Math.round(Math.max(f.w, f.h) / 25.4 * DPI_RECORTE);
    const esc = Math.min(1, maxLado / Math.max(ancho, alto));
    ancho = Math.round(ancho * esc);
    alto = Math.round(alto * esc);
    const src = aMat(base);
    const origen = cv.matFromArray(4, 1, cv.CV_32FC2, [ai.x, ai.y, ad.x, ad.y, bd.x, bd.y, bi.x, bi.y]);
    const destino = cv.matFromArray(4, 1, cv.CV_32FC2, [0, 0, ancho, 0, ancho, alto, 0, alto]);
    const M = cv.getPerspectiveTransform(origen, destino);
    const plana = new cv.Mat();
    cv.warpPerspective(src, plana, M, new cv.Size(ancho, alto), cv.INTER_LINEAR, cv.BORDER_REPLICATE, new cv.Scalar());
    const salida = deMat(plana, lienzo(ancho, alto));
    [src, origen, destino, M, plana].forEach(m => m.delete());
    return salida;
}

// ---------- Filtros (iguales a app.js 2.3.1) ----------
function crearCurva(negro, blanco, gamma) {
    const curva = new Uint8ClampedArray(256);
    for (let v = 0; v < 256; v++) {
        const x = Math.min(1, Math.max(0, (v / 255 - negro) / (blanco - negro)));
        curva[v] = Math.round(255 * Math.pow(x, gamma));
    }
    return curva;
}
const CURVA_COLOR = crearCurva(0.05, 0.92, 1.1);
const CURVA_BN = crearCurva(0.30, 0.88, 1.6);

function percentil(hist, total, q) {
    let acum = 0;
    for (let v = 0; v < 256; v++) {
        acum += hist[v];
        if (acum >= total * q) return v;
    }
    return 255;
}

function ajustarSuperficie(puntos, valorDe) {
    if (puntos.length < 6) return null;
    const M = Array.from({ length: 6 }, () => new Array(7).fill(0));
    for (const pt of puntos) {
        const t = [1, pt.x, pt.y, pt.x * pt.x, pt.x * pt.y, pt.y * pt.y];
        const v = valorDe(pt);
        for (let i = 0; i < 6; i++) {
            for (let j = 0; j < 6; j++) M[i][j] += t[i] * t[j];
            M[i][6] += t[i] * v;
        }
    }
    for (let col = 0; col < 6; col++) {
        let piv = col;
        for (let r = col + 1; r < 6; r++) if (Math.abs(M[r][col]) > Math.abs(M[piv][col])) piv = r;
        if (Math.abs(M[piv][col]) < 1e-9) return null;
        [M[col], M[piv]] = [M[piv], M[col]];
        for (let r = 0; r < 6; r++) {
            if (r === col) continue;
            const factor = M[r][col] / M[col][col];
            for (let k = col; k < 7; k++) M[r][k] -= factor * M[col][k];
        }
    }
    return M.map((fila, i) => fila[6] / fila[i]);
}
const evaluarSuperficie = (a, x, y) => a[0] + a[1] * x + a[2] * y + a[3] * x * x + a[4] * x * y + a[5] * y * y;

function fondoDelPapel(c) {
    const chico = copiaReducida(c, 400);
    const w = chico.width, h = chico.height;
    const p = chico.getContext('2d').getImageData(0, 0, w, h).data;
    liberar(chico);
    const lado = 16;
    const celdas = [];
    const hist = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)];
    for (let y0 = 0; y0 < h; y0 += lado) {
        for (let x0 = 0; x0 < w; x0 += lado) {
            const x1 = Math.min(w, x0 + lado), y1 = Math.min(h, y0 + lado);
            hist.forEach(hh => hh.fill(0));
            let n = 0;
            for (let y = y0; y < y1; y++) {
                for (let x = x0; x < x1; x++) {
                    const i = (y * w + x) * 4;
                    hist[0][p[i]]++; hist[1][p[i + 1]]++; hist[2][p[i + 2]]++;
                    n++;
                }
            }
            if (n < 30) continue;
            const color = hist.map(hh => percentil(hh, n, 0.9));
            celdas.push({ x: (x0 + x1) / 2 / w, y: (y0 + y1) / 2 / h, color, luz: (color[0] + color[1] + color[2]) / 3 });
        }
    }
    const constante = k => {
        const v = celdas.map(cel => cel.color[k]).sort((a, b) => a - b);
        return [v.length ? Math.max(1, v[Math.floor(v.length * 0.9)]) : 255, 0, 0, 0, 0, 0];
    };
    const luces = celdas.map(cel => cel.luz).sort((a, b) => a - b);
    const tope = luces.length ? luces[Math.floor(luces.length * 0.9)] : 255;
    let papel = celdas.filter(cel => cel.luz > tope * 0.5);
    const sup = ajustarSuperficie(papel, cel => cel.luz);
    if (sup) {
        const filtradas = papel.filter(cel => cel.luz >= evaluarSuperficie(sup, cel.x, cel.y) * 0.75);
        if (filtradas.length >= 12) papel = filtradas;
    }
    if (papel.length < 12) return [0, 1, 2].map(constante);
    return [0, 1, 2].map(k => ajustarSuperficie(papel, cel => cel.color[k]) || constante(k));
}

function blanquearColor(ctx, c) {
    const fondo = fondoDelPapel(c);
    const W = c.width, H = c.height;
    const datos = ctx.getImageData(0, 0, W, H);
    const p = datos.data;
    const xs = new Float32Array(W), xs2 = new Float32Array(W);
    for (let x = 0; x < W; x++) { xs[x] = (x + 0.5) / W; xs2[x] = xs[x] * xs[x]; }
    const fA = [0, 0, 0], fB = [0, 0, 0], fC = [0, 0, 0];
    for (let y = 0; y < H; y++) {
        const v = (y + 0.5) / H;
        for (let k = 0; k < 3; k++) {
            const a = fondo[k];
            fA[k] = a[0] + a[2] * v + a[5] * v * v;
            fB[k] = a[1] + a[4] * v;
            fC[k] = a[3];
        }
        let i = y * W * 4;
        for (let x = 0; x < W; x++, i += 4) {
            for (let k = 0; k < 3; k++) {
                const papel = Math.min(255, Math.max(60, fA[k] + fB[k] * xs[x] + fC[k] * xs2[x]));
                const valor = p[i + k] * 255 / papel;
                p[i + k] = CURVA_COLOR[valor >= 255 ? 255 : valor | 0];
            }
        }
    }
    ctx.putImageData(datos, 0, 0);
}

function afilar(c) {
    const src = aMat(c), borroso = new cv.Mat();
    cv.GaussianBlur(src, borroso, new cv.Size(0, 0), 1.2);
    cv.addWeighted(src, 1.7, borroso, -0.7, 0, src);
    deMat(src, c);
    src.delete(); borroso.delete();
}

function blancoNegro(c) {
    const src = aMat(c);
    const gris = new cv.Mat(), chico = new cv.Mat(), fondo = new cv.Mat(), borroso = new cv.Mat();
    const k = cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(7, 7));
    cv.cvtColor(src, gris, cv.COLOR_RGBA2GRAY);
    cv.GaussianBlur(gris, gris, new cv.Size(3, 3), 0.8);
    const ancho = Math.max(1, Math.round(gris.cols / 4)), alto = Math.max(1, Math.round(gris.rows / 4));
    cv.resize(gris, chico, new cv.Size(ancho, alto), 0, 0, cv.INTER_AREA);
    cv.dilate(chico, chico, k);
    cv.medianBlur(chico, chico, 9);
    cv.resize(chico, fondo, new cv.Size(gris.cols, gris.rows), 0, 0, cv.INTER_LINEAR);
    const d = gris.data, f = fondo.data;
    for (let i = 0; i < d.length; i++) {
        const v = d[i] * 255 / (f[i] || 1);
        d[i] = v > 255 ? 255 : v;
    }
    cv.GaussianBlur(gris, borroso, new cv.Size(0, 0), 1.2);
    cv.addWeighted(gris, 1.8, borroso, -0.8, 0, gris);
    const g = gris.data;
    for (let i = 0; i < g.length; i++) g[i] = CURVA_BN[g[i]];
    deMat(gris, c);
    [src, gris, chico, fondo, borroso, k].forEach(m => m.delete());
}

// ---------- La hoja final, con la calidad elegida (igual que aplicarModo) ----------
async function hojaFinal(rec, filtro, calidad) {
    const cal = CALIDADES[calidad] || CALIDADES.maxima;
    const f = formatoDePagina(rec.width, rec.height);
    const maxLado = f.nombre === 'Proporcional'
        ? Math.round(2400 * cal.dpi / DPI)
        : Math.round(Math.max(f.w, f.h) / 25.4 * cal.dpi);
    const c = copiaReducida(rec, maxLado);
    if (filtro === 'color') { blanquearColor(c.getContext('2d'), c); afilar(c); }
    if (filtro === 'bn') blancoNegro(c);
    const blob = await c.convertToBlob({ type: 'image/jpeg', quality: cal.jpg });
    const res = { blob, ancho: c.width, alto: c.height, formato: f.nombre };
    liberar(c);
    return res;
}

// ---------- 2.14: IA para encontrar la hoja (DocCornerNet, MIT) ----------
// Corre aquí, dentro del celular: la foto no sale a ningún lado
let sesionIA = null;
function cargarIA() {
    if (!sesionIA) {
        sesionIA = (async () => {
            importScripts('libs/ia/ort.wasm.min.js');
            ort.env.wasm.wasmPaths = new URL('libs/ia/', self.location.href).href;
            ort.env.wasm.numThreads = 1;
            return ort.InferenceSession.create(new URL('libs/ia/doccornernet_lean.ort', self.location.href).href,
                { executionProviders: ['wasm'] });
        })();
        sesionIA.catch(err => { console.error('La IA no cargó:', err); sesionIA = null; });
    }
    return sesionIA;
}
setTimeout(() => cargarIA().catch(() => { }), 1500); // se carga por adelantado

const MEDIA_IA = [0.485, 0.456, 0.406], DESV_IA = [0.229, 0.224, 0.225];
async function detectarHoja(imagen) {
    const sesion = await cargarIA();
    const c = lienzo(224, 224);
    const ctx = c.getContext('2d');
    ctx.drawImage(imagen, 0, 0, 224, 224);
    imagen.close();
    const p = ctx.getImageData(0, 0, 224, 224).data;
    const datos = new Float32Array(224 * 224 * 3);
    for (let i = 0, j = 0; i < p.length; i += 4, j += 3) {
        for (let k = 0; k < 3; k++) datos[j + k] = (p[i + k] / 255 - MEDIA_IA[k]) / DESV_IA[k];
    }
    const entrada = new ort.Tensor('float32', datos, [1, 224, 224, 3]);
    const salida = await sesion.run({ [sesion.inputNames[0]]: entrada });
    let coords = null, logit = 0;
    for (const nombre of sesion.outputNames) {
        const t = salida[nombre];
        if (t.data.length === 8) coords = Array.from(t.data);
        else if (t.data.length === 1) logit = t.data[0];
    }
    if (!coords) throw new Error('La IA no devolvió esquinas');
    return { coords, score: 1 / (1 + Math.exp(-logit)) };
}



// ---------- Pedidos de la app: "escanea esta hoja" ----------
self.onmessage = async e => {
    // 2.14: pedido de la IA ("¿dónde está la hoja?")
    if (e.data.tipo === 'detectar') {
        const { id, imagen } = e.data;
        try {
            const r = await detectarHoja(imagen);
            postMessage({ id, ok: true, coords: r.coords, score: r.score });
        } catch (err) {
            postMessage({ id, ok: false, mensaje: String((err && err.message) || err) });
        }
        return;
    }
    const { id, imagen, esquinas, giro, filtro, calidad, conBase } = e.data;
    let base = null, rec = null;
    try {
        if (!cvListo) throw new Error('OpenCV aún no carga en el trabajador');
        base = lienzo(imagen.width, imagen.height);
        base.getContext('2d').drawImage(imagen, 0, 0);
        imagen.close();
        const baseBlob = conBase ? await base.convertToBlob({ type: 'image/jpeg', quality: 0.95 }) : null;
        rec = esquinas ? enderezar(base, esquinas) : base;
        if (giro) {
            const girada = rotarCanvas(rec, giro);
            if (rec !== base) liberar(rec);
            rec = girada;
        }
        const recBlob = await rec.convertToBlob({ type: 'image/jpeg', quality: 0.95 });
        const final = await hojaFinal(rec, filtro, calidad);
        postMessage({
            id, ok: true, baseBlob, recBlob, finalBlob: final.blob,
            ancho: final.ancho, alto: final.alto, formato: final.formato
        });
    } catch (err) {
        postMessage({ id, ok: false, mensaje: String((err && err.message) || err) });
    } finally {
        if (rec && rec !== base) liberar(rec);
        liberar(base);
    }
};