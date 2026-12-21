import js from '@eslint/js'
import parser from '@typescript-eslint/parser'
import ts from '@typescript-eslint/eslint-plugin'
import hooks from 'eslint-plugin-react-hooks'

export default [{
  files: ['**/*.ts', '**/*.tsx'],
  languageOptions: { parser },
  plugins: { '@typescript-eslint': ts, 'react-hooks': hooks },
  rules: {
    ...js.configs.recommended.rules,
    ...ts.configs.recommended.rules,
    'no-undef': 'off',
    'no-unused-vars': 'off',
    'react-hooks/rules-of-hooks': 'error',
    'react-hooks/exhaustive-deps': 'error',
  },
}]
