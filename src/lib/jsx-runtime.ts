// Referencias ESM estables para evitar repetir la adaptación CommonJS en cada elemento JSX.
import * as runtime from 'react/jsx-runtime';

export const { jsx, jsxs, Fragment } = runtime;
