import { PracticeApp } from './app/practice';

const app = new PracticeApp(document.getElementById('stage')!);
(window as unknown as { app: PracticeApp }).app = app;
