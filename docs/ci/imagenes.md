# Imágenes Docker del CI

El laboratorio usa Linux AMD64. El archivo `scripts/ci/ci-images.lock.json` fija el manifiesto de plataforma y el ID de configuración de cada imagen. Un cambio de etiqueta requiere actualizar ambos valores en los dos ERP, revisar el origen y probar el puente. El Node completo se reserva para la prueba HTTP local.

1. El trabajo de imágenes calcula una huella de las seis etiquetas, sus digest e ID para la revisión, la plataforma, el repositorio, la ejecución y el intento que preparó el lote. Los reintentos parciales pueden reutilizar ese lote dentro de la misma ejecución.
2. Cada máquina obtiene su selección de GHCR en paralelo con la preparación del entorno. SQL de LibrePaq necesita PostgreSQL, SQL de LibreCarga usa cuatro servicios y el puente usa los seis. Si falla el espejo se consulta el mismo digest en ECR o Docker Hub. Los errores de integridad detienen el proceso. Sólo se reintentan fallos transitorios.
3. Antes de iniciar el laboratorio se espera la descarga del intento actual, se comprueba la retirada de las credenciales de GHCR y se vuelven a revisar los ID sin consultar los registros. El control final exige comprobantes para SQL y para cada pareja de revisiones seleccionada.
4. En main, al cambiar los pines, el flujo **Espejo de imágenes de CI** copia los manifiestos sin convertirlos y los prueba desde otro runner de solo lectura. También se puede ejecutar manualmente sobre main. El primer PR puede usar el origen mientras se crea el paquete. No se requieren tokens personales.
5. Para diagnosticar el laboratorio en LibreCarga usa `node scripts/puente/ci-images.mjs both`. En LibrePaq usa `node scripts/ci/librecarga-sql.mjs` con Docker local. Si el ID de una etiqueta ya presente es incorrecto, inspecciona el contenido y corrige la caché del laboratorio antes de continuar.

Un HTTP 429 indica saturación o límite de peticiones. Ante 401 o 403 revisa el acceso de Actions al paquete. Ante manifiesto ausente revisa los pines y el último flujo de copia. No sustituyas un digest por una etiqueta flotante.
