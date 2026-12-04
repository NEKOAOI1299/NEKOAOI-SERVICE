(function () {
    const SERIESON_HISTORY_KEY = 'nekoaoi_serieson_historial_v2';
    let quizCurrentStep = 0;
    let quizAnswers = [];
    let seriesOnHistorial = [];

    try {
        seriesOnHistorial = JSON.parse(localStorage.getItem(SERIESON_HISTORY_KEY) || '[]');
        if (!Array.isArray(seriesOnHistorial)) seriesOnHistorial = [];
    } catch (_) {
        seriesOnHistorial = [];
    }

    const seriesOnQuestions = [
        {
            categoria: "Género base",
            texto: "¿Qué género quieres como base principal hoy?",
            opciones: [
                { label: "Acción", genero: "Acción", pts: 5 },
                { label: "Comedia", genero: "Comedia", pts: 5 },
                { label: "Drama", genero: "Drama", pts: 5 },
                { label: "Fantasía", genero: "Fantasía", pts: 5 }
            ]
        },
        {
            categoria: "Segundo contraste",
            texto: "¿Qué segundo género o contraste te gustaría sumar?",
            opciones: [
                { label: "Aventura", genero: "Aventura", pts: 4 },
                { label: "Romance", genero: "Romance", pts: 4 },
                { label: "Misterio", genero: "Misterio", pts: 4 },
                { label: "Slice of Life", genero: "Slice of Life", pts: 4 }
            ]
        },
        {
            categoria: "Mundo y acción (Tags)",
            texto: "¿Qué tipo de mundo o temática te atrae más?",
            opciones: [
                { label: "Combates, artes marciales o superpoderes", tags: ["Martial Arts", "Super Power", "Action", "Samurai"] },
                { label: "Magia, isekai o demonios", tags: ["Magic", "Isekai", "Demons", "Fantasy"] },
                { label: "Ciencia ficción, mecha o espacio", tags: ["Sci-Fi", "Mecha", "Space", "Cyberpunk"] },
                { label: "Cualquier mundo o temática", tags: [] }
            ]
        },
        {
            categoria: "Tono y trama (Tags)",
            texto: "¿Qué tono o atmósfera prefieres complementar?",
            opciones: [
                { label: "Escuela o vida cotidiana", tags: ["School", "Slice of Life", "Iyashikei"] },
                { label: "Misterio, psicológico o suspenso", tags: ["Mystery", "Psychological", "Thriller"] },
                { label: "Romance, drama o histórico", tags: ["Romance", "Drama", "Historical"] },
                { label: "Cualquier tono está bien", tags: [] }
            ]
        },
        {
            categoria: "Duración",
            texto: "¿De cuántos capítulos te gustaría que sea?",
            opciones: [
                { label: "13 capítulos o menos", minCaps: 1, maxCaps: 13 },
                { label: "14 a 26 capítulos", minCaps: 14, maxCaps: 26 },
                { label: "27 a 50 capítulos", minCaps: 27, maxCaps: 50 },
                { label: "50 o más capítulos", minCaps: 51, maxCaps: null },
                { label: "Cualquier cantidad", minCaps: null, maxCaps: null }
            ]
        },
        {
            categoria: "Época",
            texto: "¿De qué época prefieres el anime?",
            opciones: [
                { label: "1990 a 2000", minAnio: 1990, maxAnio: 2000 },
                { label: "2000 a 2010", minAnio: 2000, maxAnio: 2010 },
                { label: "2010 a 2020", minAnio: 2010, maxAnio: 2020 },
                { label: "2020 en adelante", minAnio: 2020, maxAnio: Math.max(2030, new Date().getFullYear()) },
                { label: "Cualquier año", minAnio: null, maxAnio: null }
            ]
        }
    ];

    function obtenerUsuarioIdActual() {
        try {
            const raw = localStorage.getItem('anibase_user');
            if (!raw) return '';
            const parsed = JSON.parse(raw);
            return parsed?._id || parsed?.id || parsed?.email || parsed?.username || '';
        } catch (_) {
            return '';
        }
    }

    function startSeriesOnQuiz() {
        quizCurrentStep = 0;
        quizAnswers = [];
        document.getElementById('quizWelcomeView')?.classList.add('hidden');
        document.getElementById('quizResultView')?.classList.add('hidden');
        document.getElementById('quizCargando')?.classList.add('hidden');
        document.getElementById('quizQuestionsView')?.classList.remove('hidden');
        renderSeriesOnQuestion();
    }

    function renderSeriesOnQuestion() {
        if (quizCurrentStep >= seriesOnQuestions.length) {
            consultarSeriesOnIA();
            return;
        }

        const q = seriesOnQuestions[quizCurrentStep];
        const progressEl = document.getElementById('quizProgressText');
        const categoryEl = document.getElementById('quizCategoryBadge');
        const titleEl = document.getElementById('quizQuestionTitle');
        const container = document.getElementById('quizOptionsContainer');

        if (progressEl) progressEl.textContent = `Pregunta ${quizCurrentStep + 1} de ${seriesOnQuestions.length}`;
        if (categoryEl) categoryEl.textContent = q.categoria;
        if (titleEl) titleEl.textContent = q.texto;
        if (!container) return;

        container.innerHTML = '';
        q.opciones.forEach((opcion) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = "bg-darkbg hover:bg-gray-800 border border-gray-800 hover:border-pink-500 text-gray-200 text-left p-4 rounded-xl text-sm font-medium transition flex items-center justify-between group shadow cursor-pointer";
            btn.innerHTML = `<span>${escapeHtml(opcion.label)}</span><i class="fa-solid fa-chevron-right text-gray-600 group-hover:text-pink-400"></i>`;
            btn.onclick = () => {
                quizAnswers.push(opcion);
                quizCurrentStep++;
                renderSeriesOnQuestion();
            };
            container.appendChild(btn);
        });
    }

    async function consultarSeriesOnIA() {
        document.getElementById('quizQuestionsView')?.classList.add('hidden');
        document.getElementById('quizResultView')?.classList.add('hidden');
        document.getElementById('quizCargando')?.classList.remove('hidden');

        const baseApi = typeof BASE_URL === 'string' && BASE_URL ? BASE_URL : '';
        const usuarioId = obtenerUsuarioIdActual();

        try {
            const res = await fetch(`${baseApi}/api/serieson/recomendar`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    answers: quizAnswers,
                    usuarioId,
                    excludeKeys: seriesOnHistorial
                })
            });

            if (!res.ok) {
                throw new Error('Error en la respuesta del servidor');
            }

            const data = await res.json();
            const recomendaciones = Array.isArray(data.recomendaciones) ? data.recomendaciones : [];

            recomendaciones.forEach((item) => {
                const key = String(item._id || item.idAnilist || item.titulo || '').trim().toLowerCase();
                if (key && !seriesOnHistorial.includes(key)) {
                    seriesOnHistorial.push(key);
                }
            });
            if (seriesOnHistorial.length > 80) {
                seriesOnHistorial = seriesOnHistorial.slice(-80);
            }
            localStorage.setItem(SERIESON_HISTORY_KEY, JSON.stringify(seriesOnHistorial));

            renderResultadosSeriesOn(recomendaciones);
        } catch (err) {
            console.error('Error en SeriesOn IA:', err);
            document.getElementById('quizCargando')?.classList.add('hidden');
            document.getElementById('quizResultView')?.classList.remove('hidden');
            const resultContainer = document.getElementById('quizResultContent');
            if (resultContainer) {
                resultContainer.innerHTML = `<p class="text-sm text-gray-400 text-center">No se pudo completar la búsqueda en este momento. Intenta de nuevo en unos segundos.</p>`;
            }
        }
    }

    function renderResultadosSeriesOn(items) {
        document.getElementById('quizCargando')?.classList.add('hidden');
        document.getElementById('quizResultView')?.classList.remove('hidden');

        const resultContainer = document.getElementById('quizResultContent');
        if (!resultContainer) return;

        if (!items.length) {
            resultContainer.innerHTML = `<p class="text-sm text-gray-400 text-center">No se encontraron títulos nuevos fuera de tu lista con esa combinación.</p>`;
            return;
        }

        resultContainer.innerHTML = items.map((anime, idx) => {
            if (anime._id && typeof animeLookup === 'object') {
                animeLookup[anime._id] = anime;
            }

            const titulo = anime.titulo || 'Sin título';
            const origenBadge = anime.fuente === 'anilist' ? 'AniList' : 'Catálogo';
            const anioTexto = anime.anio ? `${anime.anio}` : '';
            const capsTexto = anime.episodios ? `${anime.episodios} cap.` : (anime.tipo || 'Serie');
            const motivo = anime.motivoIA || 'Seleccionado por afinidad y bajo nivel de popularidad.';
            const imgSrc = anime.imagenUrl || `https://placehold.co/120x170/181a20/13C8D6?text=${encodeURIComponent(titulo)}`;

            const actionBtn = anime._id
                ? `<button type="button" onclick="openAnimeDetail('${escapeHtml(String(anime._id))}')" class="mt-2 inline-flex items-center gap-1.5 text-xs font-bold text-accent hover:underline cursor-pointer"><i class="fa-solid fa-up-right-from-square"></i> Ver ficha</button>`
                : `<span class="mt-2 inline-block text-[11px] text-gray-500">Descubrimiento externo</span>`;

            return `
                <div class="flex flex-col sm:flex-row gap-4 items-start sm:items-center bg-darkbg/90 border border-gray-800 rounded-2xl p-4">
                    <span class="text-xs font-extrabold text-pink-400 w-6 shrink-0">#${idx + 1}</span>
                    <img src="${escapeHtml(imgSrc)}" alt="${escapeHtml(titulo)}" class="w-16 h-24 rounded-xl object-cover border border-gray-800 bg-gray-900 shrink-0">
                    <div class="min-w-0 flex-1 space-y-1">
                        <div class="flex flex-wrap items-center gap-2 text-[10px] font-bold">
                            <span class="bg-accent/20 text-accent border border-accent/30 px-2 py-0.5 rounded">${escapeHtml(origenBadge)}</span>
                            <span class="text-gray-400">${escapeHtml(capsTexto)}</span>
                            ${anioTexto ? `<span class="text-gray-500">• ${escapeHtml(anioTexto)}</span>` : ''}
                        </div>
                        <h5 class="text-sm font-extrabold text-white truncate">${escapeHtml(titulo)}</h5>
                        <p class="text-xs text-gray-300 leading-relaxed">${escapeHtml(motivo)}</p>
                        ${actionBtn}
                    </div>
                </div>
            `;
        }).join('');
    }

    window.startSeriesOnQuiz = startSeriesOnQuiz;
    window.renderSeriesOnQuestion = renderSeriesOnQuestion;
})();