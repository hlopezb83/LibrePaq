import js from '@eslint/js';
import ts from 'typescript-eslint';
export default [
  { ignores: ['**/node_modules/**','**/*.d.ts','dist/**','reports/**'] },
  {
    files: ['src/**/*.{ts,tsx}'],
    languageOptions: {parser: ts.parser, parserOptions: {ecmaFeatures:{jsx:true}}},
    plugins: { '@typescript-eslint': ts.plugin },
    rules: {
      ...js.configs.recommended.rules, 'no-undef': 'off', 'no-unused-vars':'off',
      'no-redeclare':'off', 'no-dupe-class-members':'off', 'no-unused-expressions':'off',
      '@typescript-eslint/no-explicit-any': 'error','@typescript-eslint/no-unused-vars':['error',{argsIgnorePattern:'^_',varsIgnorePattern:'^_'}],
      'eqeqeq':['error','always',{null:'ignore'}], 'no-debugger':'error'
    }
  }
];
