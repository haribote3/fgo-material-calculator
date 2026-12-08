import {copyFileSync,writeFileSync} from 'node:fs';
for (const f of ['index.html','lab.html','app.css','recognition.html','evaluation.html','layout.html','planner.html','count.html','skills.html','style.css']) copyFileSync(f,`dist/${f}`);
copyFileSync('LICENSE', 'dist/license.txt');
writeFileSync('dist/.nojekyll','');
