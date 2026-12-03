# Lumbre · Audiolibros

Demo gratuita con grabaciones en español de LibriVox. Abre un título, elige un capítulo y vuelve a la misma posición al entrar desde el mismo navegador.

Para probar localmente desde esta carpeta:

```powershell
python -m http.server 8773 --bind 127.0.0.1 --directory dist
```

Abre http://127.0.0.1:8773. Para alojarlo, publica el contenido de `dist/` en un servidor estático con HTTPS.

**Importar PDF** guarda el texto extraído en la biblioteca del navegador y aprovecha los marcadores cuando están disponibles.

**Importar archivo** acepta PDF, EPUB y audio MP3, M4A, MP4, AAC, WAV u OGG que el navegador pueda reproducir. Los archivos se guardan en ese navegador. Lumbre extrae la primera página como miniatura para los PDF y busca la portada y el índice de los EPUB. Los PDF sin marcadores usan encabezados de capítulo reconocibles o grupos de hasta diez páginas. Los libros importados antes de esta mejora pueden volver a importarse para obtener portada y secciones nuevas.

Si un PDF procede de un escáner, activa **Reconocer texto de páginas escaneadas** al importarlo. El reconocimiento se ejecuta en el dispositivo, necesita descargar los datos del idioma español la primera vez y puede tardar bastante en documentos largos. La calidad depende de la legibilidad del escaneo.

La pestaña **Lectura** resalta el fragmento narrado y permite saltar a otro tocándolo. El modo predeterminado **Automática · Inicio rápido** elige una voz en español del navegador y da prioridad a voces naturales, neuronales o mejoradas. Empieza sin descargar Dora si hay una voz disponible. Algunas voces del navegador necesitan conexión; su calidad y disponibilidad dependen del dispositivo.

**Dora** es la alternativa de síntesis en el dispositivo con Kokoro-82M y fonetización en español latinoamericano. La primera reproducción descarga aproximadamente 92 MB de parámetros y 22 MB de entorno de ejecución. Los recursos se conservan en la caché del navegador cuando hay espacio disponible. La descarga y la preparación del motor muestran estados distintos. Dora puede ser más lenta que el audio en equipos con poca capacidad de cálculo; el modo automático evita esa síntesis cuando el navegador ofrece voz en español.

La narración de Dora empieza con un fragmento corto, prepara el siguiente mientras reproduce y reutiliza los últimos doce audios generados durante la sesión. Pausar o saltar descarta el trabajo pendiente sin descargar de nuevo el modelo. Si la preparación del motor se atasca durante 25 segundos, o una generación tarda más de 45 segundos, intenta continuar con una voz en español disponible. **Escuchar ahora con otra voz** permite evitar la espera inicial. Se guarda el punto del audio original o la posición aproximada del texto en cada navegador.

En **Lectura → Descargar audio** puedes elegir una sección o todo el PDF para guardarlo con Dora. La ventana recomienda hacerlo cuando la voz del dispositivo se entiende mal. El porcentaje mide qué parte del texto ya se procesó. **Escuchar parte guardada** reproduce el audio disponible sin volver a sintetizarlo. Cada fragmento se guarda en el navegador, incluso mientras la pestaña está en segundo plano si el sistema la mantiene activa. Si el sistema suspende el navegador o cierras la pestaña, vuelve a abrir Lumbre en el mismo navegador para continuar desde el último fragmento guardado. Una pausa manual se reanuda desde **Descargar audio**.

La opción **Mantener pantalla activa con Lumbre visible** depende del navegador. El audio ocupa unos 173 MB por hora y se puede borrar desde Lectura. Borrar el PDF también elimina su audio.

Para comprobar los tiempos de espera, la cancelación y la reutilización de audio con Node.js 24 o posterior:

```powershell
node --test tests/neural-voice.test.mjs
```

En Android, abre el sitio en Chrome y usa la opción de instalación del menú. En iPhone, abre el sitio en Safari y usa **Compartir → Añadir a pantalla de inicio → Abrir como app web**, si aparece. La aplicación instalable es una PWA.

El catálogo incluye la [primera parte de Don Quijote](https://librivox.org/don-quijote-vol-1-by-miguel-de-cervantes-saavedra/), [Lazarillo de Tormes](https://librivox.org/lazarillo-de-tormes/) y [Leyendas](https://librivox.org/leyendas-by-gustavo-adolfo-becquer/). Los MP3 se reproducen desde Internet Archive. El extractor usa PDF.js 6.5.438, con su licencia en `dist/vendor/LICENSE`.

El motor de voz usa [Kokoro JS 1.2.1](https://github.com/hexgrad/kokoro/tree/main/kokoro.js), los [pesos ONNX de Kokoro](https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX) y [el código fuente de ephone](https://github.com/sjmik/ephone-js/tree/master/emscripten), distribuido como [ephone 1.0.2](https://www.npmjs.com/package/ephone/v/1.0.2). Sus licencias se incluyen en `dist/vendor/voice`.

El importador de EPUB utiliza [fflate 0.8.3](https://github.com/101arrowz/fflate). Para el OCR utiliza [Tesseract.js 6.0.1](https://github.com/naptha/tesseract.js) y Tesseract.js Core 6.0.0. Las licencias están en `dist/vendor`.

La ilustración principal y las tres portadas en `dist/assets` fueron creadas con ImageGen. Cada WebP guarda su prompt en los metadatos de la imagen.
