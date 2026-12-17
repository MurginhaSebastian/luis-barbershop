# Evidencia de QA de las subfases 2.1 y 2.2

## 1. Alcance y revisión de Git

La auditoría parte de `7f9714b`, en `feat/fase-2-2-estaciones-whatsapp`. `git fetch origin` y `git pull --ff-only` confirmaron que la rama ya estaba al día. El árbol de archivos seguidos estaba limpio. `.agents/` y `.codex/` ya estaban sin seguir. `4899fdf` (subfase 2.1) es antecesor de la rama vía `fb8927e` (PR #2).

| Hash | Cambio |
| --- | --- |
| `7f9714b` | Validación y documentación de estaciones |
| `42dd4c9` | Bloqueo de WhatsApp, auditoría y PostgreSQL |
| `a7f7e9a` | Pruebas de QR, permisos y duración |
| `e7e8e92` | Cuatro estaciones y auditoría para el dueño |
| `5004abc` | Mi silla y turnos propios |
| `e099234` | Tarjeta táctil y modal |
| `a28eec6` | Enlaces y QR |
| `41e61d5` | Reservas públicas al bot |
| `ad4713f` | Operaciones por rol |
| `59234d7` | Proyección por estación |

Se verificó el destino de `DATABASE_URL` sin exponer credenciales. `.env` apunta a `localhost:5433`, base `barbershop`. `.env.local` estaba ausente. Las pruebas con escritura usaron PostgreSQL 17 desechable en `127.0.0.1:55432`, con bases aisladas para Vitest, navegador y actualización SQL. El navegador usó perfiles y un número de prueba. No se enviaron mensajes a clientes ni se ejecutaron migraciones de producción.
