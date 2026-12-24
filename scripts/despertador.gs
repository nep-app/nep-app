/**
 * Despertador do carteiro — vive no Google Apps Script (script.google.com), grátis.
 *
 * O horário do GitHub é "quando der" (medido em dezembro de 2026: metade das
 * vezes, mais de 7 h entre duas voltas). Isto acorda o carteiro de 15 em 15 min.
 *
 * A chave NUNCA se escreve aqui: vai em Definições do projeto → Propriedades do
 * script, com o nome GITHUB_TOKEN. É uma chave do GitHub só para o repositório
 * nep-app e só com a permissão "Actions: Read and write".
 *
 * Para ligar: escolher a função `ligar` e carregar em Executar (uma vez).
 */
const VOLTA = 'https://api.github.com/repos/nep-app/nep-app/actions/workflows/reminders.yml/dispatches';
const RAMO = 'claude/branch-naming-docs-CwjcE';

function acordar() {
  const chave = PropertiesService.getScriptProperties().getProperty('GITHUB_TOKEN');
  if (!chave) throw new Error('Falta a propriedade GITHUB_TOKEN.');
  UrlFetchApp.fetch(VOLTA, {
    method: 'post',
    contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + chave, Accept: 'application/vnd.github+json' },
    payload: JSON.stringify({ ref: RAMO }),
  }); // se o GitHub recusar, isto dá erro e o Google avisa por email
}

function ligar() {
  desligar();
  acordar(); // se a chave estiver errada, para aqui
  ScriptApp.newTrigger('acordar').timeBased().everyMinutes(15).create();
}

function desligar() {
  ScriptApp.getProjectTriggers().forEach(t => ScriptApp.deleteTrigger(t));
}
