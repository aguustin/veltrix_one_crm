import node from '@crm/config/eslint/node';

// Herramienta de desarrollo: la salida por consola es su interfaz.
export default [...node, { rules: { 'no-console': 'off' } }];
