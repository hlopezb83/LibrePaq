# Imágenes Docker del CI

El laboratorio usa Linux AMD64. El archivo `scripts/ci/ci-images.lock.json` fija el manifiesto de plataforma y el ID de configuración de cada imagen. Un cambio de etiqueta requiere actualizar ambos valores en los dos ERP, revisar el origen y probar el puente. El Node completo se reserva para la prueba HTTP local.

1. El trabajo de imágenes lee el paquete GHCR del propio repositorio. Si no está disponible, busca el mismo manifiesto en ECR (Supabase) o Docker Hub (Node). Un error de integridad detiene la ejecución. Los reintentos se limitan a descargas transitorias.
2. Cada ejecución guarda PostgreSQL en `ci-images-<run_id>-sql`. Si se requiere el puente, `ci-images-<run_id>-bridge` contiene los otros cinco servicios. SQL descarga sólo el primer archivo y el puente descarga ambos. Cada consumidor comprueba los ID sin consultar los registros. Si los archivos caducaron después de un día, vuelve a ejecutar el flujo completo.
3. En main, al cambiar los pines, el flujo **Espejo de imágenes de CI** copia los manifiestos sin convertirlos y los prueba desde otro runner de solo lectura. También se puede ejecutar manualmente sobre main. El primer PR puede usar el origen mientras se crea el paquete. No se requieren tokens personales.
4. Para diagnosticar el laboratorio en LibreCarga usa `node scripts/puente/ci-images.mjs both`. En LibrePaq usa `node scripts/ci/librecarga-sql.mjs` con Docker local. Si el ID de una etiqueta ya presente es incorrecto, inspecciona el contenido y corrige la caché del laboratorio antes de continuar.

Un HTTP 429 indica saturación o límite de peticiones. Ante 401 o 403 revisa el acceso de Actions al paquete. Ante manifiesto ausente revisa los pines y el último flujo de copia. No sustituyas un digest por una etiqueta flotante.
