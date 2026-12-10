import { test } from 'node:test';
import assert from 'node:assert/strict';
import { autoAprobable } from '../lib/permisos.mjs';

const PDD = 'C:\\pdd\\bin\\pdd.mjs';
const ok = (c) => autoAprobable(c, { pdd: PDD });

test('aprueba pdd, lectura y Gradle tal como los escriben los agentes', () => {
  for (const c of [
    `$env:JAVA_HOME='C:\\jdk-21'; $env:Path="$env:JAVA_HOME\\bin;$env:Path"; node "C:\\pdd\\bin\\pdd.mjs" verificar`,
    'node "C:/pdd/bin/pdd.mjs" estado 2>&1',
    'git --no-pager diff 3bbcba1f -- src/A.java',
    'git -C ..\\front status --short; git branch --show-current',
    "$paths=@('a.md','b.md'); foreach ($p in $paths) { if (Test-Path $p) { Get-Content -Raw $p } }",
    "Select-String -Path 'x.md' -Pattern 'HU' | Select-Object -First 5",
    "rg -n 'enum.*ACTIVITY' domain",
    '.\\gradlew.bat test --tests "*UseCaseTest" --console=plain',
  ]) assert.ok(ok(c), c);
});

test('deja el permiso normal para escrituras, git que cambia, otros scripts y redirecciones', () => {
  for (const c of [
    'Remove-Item -Recurse build',
    'git commit -m x',
    'git branch -D feature',
    'git push origin main',
    'node otro.mjs',
    'node "C:\\pdd\\bin\\pdd.mjs" estado; mvn deploy',
    'Get-Content a.txt > b.txt',
    'Get-ChildItem | ForEach-Object { Remove-Item $_ }',
    '$x = Invoke-WebRequest http://x',
    'Get-Content "$(whoami)"',
    './gradlew publish',
    "Get-Content 'a",
  ]) assert.ok(!ok(c), c);
});
