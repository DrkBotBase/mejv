const { rateLimit } = require('express-rate-limit');

const createLimiter = ({ windowMs, limit, message }) => {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { message }
  });
};

module.exports = {
  contactLimiter: createLimiter({ windowMs: 15 * 60 * 1000, limit: 3, message: 'Demasiadas solicitudes. Intenta nuevamente en 15 minutos.' }),
  trackLimiter: createLimiter({ windowMs: 1 * 60 * 1000, limit: 5, message: 'Demasiadas descargas seguidas. Espera un momento.' }),
  apiLimiter: createLimiter({ windowMs: 10 * 60 * 1000, limit: 50, message: 'Límite de descargas alcanzado.' }),
  playerLimiter: createLimiter({ windowMs: 10 * 60 * 1000, limit: 30, message: 'Demasiadas solicitudes del reproductor. Espera un momento.' }),
  shopLimiter: createLimiter({ windowMs: 10 * 60 * 1000, limit: 10, message: 'Demasiados intentos de pago. Espera un momento.' }),
  licenseLimiter: createLimiter({ windowMs: 10 * 60 * 1000, limit: 30, message: 'Demasiadas solicitudes. Espera un momento.' }),
  restoreLimiter: createLimiter({ windowMs: 60 * 60 * 1000, limit: 5, message: 'Demasiados intentos. Espera una hora.' }),
  loginLimiter: createLimiter({ windowMs: 60 * 60 * 1000, limit: 5, message: 'Demasiados intentos de inicio de sesión.' })
};