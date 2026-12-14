/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { MockFile } from '../helpers/file-upload'

/**
 * Common test file fixtures for E2E tests
 */

export const SIMPLE_PROJECT: MockFile[] = [
  {
    name: 'readme.md',
    path: 'project/readme.md',
    content: '# Simple Project\n\nA basic test project.',
  },
  {
    name: 'main.js',
    path: 'project/src/main.js',
    content: 'console.log("Hello, World!");',
  },
  {
    name: 'utils.js',
    path: 'project/src/utils.js',
    content: 'export const sum = (a, b) => a + b;',
  },
]

export const REACT_PROJECT: MockFile[] = [
  {
    name: 'package.json',
    path: 'my-app/package.json',
    content: JSON.stringify(
      {
        name: 'my-app',
        version: '1.0.0',
        dependencies: { react: '^18.0.0' },
      },
      null,
      2
    ),
  },
  {
    name: 'App.tsx',
    path: 'my-app/src/App.tsx',
    content: `import React from 'react';

export default function App() {
  return <div>Hello from React</div>;
}`,
  },
  {
    name: 'index.tsx',
    path: 'my-app/src/index.tsx',
    content: `import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';

const root = ReactDOM.createRoot(document.getElementById('root')!);
root.render(<App />);`,
  },
  {
    name: 'styles.css',
    path: 'my-app/src/styles.css',
    content: `body {
  margin: 0;
  font-family: sans-serif;
}`,
  },
  {
    name: 'Button.tsx',
    path: 'my-app/src/components/Button.tsx',
    content: `import React from 'react';

interface ButtonProps {
  onClick: () => void;
  children: React.ReactNode;
}

export const Button: React.FC<ButtonProps> = ({ onClick, children }) => (
  <button onClick={onClick}>{children}</button>
);`,
  },
]
