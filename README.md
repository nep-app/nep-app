# NEP.app — Harm Reduction Tracker

> Aplicação web de redução de danos para consumo de substâncias psicoativas

<!-- Fonte única da versão: package.json. Atualizar lá; este número deve acompanhar. -->
**Versão actual: v9.18.1**

A app começou como um tracker simples e evoluiu para uma plataforma completa de redução de danos — agnóstica à substância, que funciona para estimulantes, dissociativos, empatogénios ou qualquer outra substância que o utilizador queira monitorizar.

O objectivo não é julgar. É ajudar a consumir de forma mais consciente, identificar padrões, perceber o impacto no bem-estar e reduzir gradualmente ao ritmo de cada pessoa.

---

## O que a app faz hoje

Barra de baixo: **Início · Padrões · Análises · Histórico · Config**.

### Princípios (linhas vermelhas — ver CLAUDE.md)
- **Redução de danos**, nunca abstinência nem 12 passos. Tom neutro, sem moralismo.
- **Regra do elogio:** elogio e cores verde/vermelho só existem quando há uma
  meta que a própria pessoa definiu. Sem meta, a app só descreve.
- **A app tem de poder dizer "não sei":** cada número de relação ou efeito
  tem um mínimo de dados e um teste contra o acaso (p por permutação,
  `src/utils/stats.js`). Quando não chega, a app diz "não se distingue do acaso"
  ou "ainda há poucos dados". As correlações nunca se ordenam pelas mais fortes.
- **Nunca inventar mg:** os mg por dia só existem com pesagens reais.

### Início — registar
- **Consumos** (hora, substância, notas) e **pesagens** da balança. Os mg por
  consumo/dia calculam-se entre pesagens; dias com só parte medida aparecem
  como "≥ X mg"; períodos "não sei se pesei" ficam sem mg.
- **Sono** (hora de deitar, horas dormidas, "não dormi"; os "gatilhos" saíram
  na v8.4.1 — os ciclos antigos guardam os seus). O ciclo conta para o
  dia em que se acorda. Ao criar o ciclo, "☀️ Como acordaste?" (opcional): humor
  e energia na mesma escala de 1 a 10 do bem-estar, gravados também como
  bem-estar dessa manhã.
- **Bem-estar** rápido: humor e energia numa escala de **1 a 10** (um toque por
  linha, todos os números à vista, palavras só nas pontas; ao lado aparece a
  palavra do número escolhido, ex. "6 · assim-assim"; tocar outra vez desmarca —
  sem toque fica em branco, nunca se inventa um valor). Em "mais detalhes":
  data, água, comida, sesta, social, sintomas, notas.
- **Emoções** (no bem-estar e no registo só de emoções): **9 famílias** em
  grelha (bem · calma · com energia · em baixo · ansiosa · irritada · cansada ·
  desligada · craving); tocar na família já conta, e por baixo aparecem as
  palavras exatas dessa família, se se quiser. Por cima, **"As tuas"**: as 4
  mais escolhidas nos teus registos (só aparece quando há dados). As palavras
  gravam-se exatamente como antes, por isso os registos antigos e as Análises
  não mudam; uma família sem palavra exata grava o seu nome (as novas: "😊 Bem",
  "⚡ Com energia", "😢 Em baixo", "🔌 Desligada/o"; calma, ansiosa, irritada,
  cansada e craving gravam a palavra que já existia). Cores neutras: nenhuma
  família é "boa" ou "má".
- **Como a app fala de ti** (Definições): "cansada" · "cansado" · "cansade"
  (= "cansada/o", como antes). Muda só o que se lê nas emoções e nas intenções;
  os dados gravam sempre a mesma palavra.
- **Reflexões** e **pensamentos**.
- **Uma pausa antes** (antigo "Surfar o impulso"): escolhe-se **meta a meta**. Ao criar ou editar uma meta
  de consumo há a opção "Quando passares esta meta, oferecer exercícios para
  adiar" (desligada nas metas novas). Ao registar um consumo que passe uma meta
  com a opção ligada, aparecem exercícios para adiar (timer de 15 min,
  respiração, ancorar…), com "Registar agora" sempre à mão e todas as metas
  passadas listadas; sem nenhuma meta a pedir, o registo é um toque só. Metas
  antigas (de antes da v8.1.0) continuam ligadas como sempre. O interruptor das
  Config é o geral: desligado, nunca aparece. No modo demo aparece sempre. O
  momento fica guardado logo ao abrir o primeiro exercício.
- **Uma pausa (sempre à mão, v9.4.0/v9.5.0):** botão "🌬️ Pausa" no Início
  (no relógio, encostado à direita da reflexão de hoje) abre os mesmos
  exercícios a qualquer hora, sem meta, incluindo a pausa de 15 min com textos
  neutros. Não é um impulso: fica como memória (`urgeEvents` com `kind:
  'free'`) no ecrã do dia e no Histórico ("Tudo"), com caixote para apagar, mas
  NÃO entra nas estatísticas do "Uma pausa antes", nem em contas/correlações,
  nem no research.
- **Análises mais limpas (v9.6.0):** emoções e gatilhos vs consumos comparam
  cada etiqueta só com dias com um número parecido de etiquetas registadas
  (`compareLabelsByDay`); antes quase todas as emoções pareciam ir com mais
  consumos, por nesses dias se registar mais. No Estado, uma linha por emoção
  (+/− e "pode ser acaso"/"dificilmente é acaso"); na Reflexão Geral as
  emoções que passam juntam-se numa frase. "Quão espalhados estão os
  consumos" passa a ser a janela mais curta onde cabe metade dos consumos
  (dá a volta à meia-noite). Horas de sono → consumos: "no dia em que
  acordaste" e nota de aritmética.
- **Horas acordada e pausas (v9.7.0):** a hora de deitar (relógio) sai
  das correlações; entra **horas acordada** (do acordar anterior até deitar,
  calculado pelo sono do ciclo). Um dia sem ciclo pelo meio = sem valor (não
  se adivinha); "Não dormi" não fecha o período. No cartão do "Uma pausa
  antes": data da última pausa e porque deixou de aparecer (nenhuma meta
  com a opção ligada / interruptor geral).
- **Sincronização a sério (v9.8.0):** a app vai buscar o que mudou noutros
  aparelhos ao abrir e ao voltar a ela (no máximo 1×/min); editar e apagar
  sobem logo, como os registos novos; depois de chegar alguma coisa o ecrã
  relê tudo (antes só aparecia ao fechar e abrir). "Sincronizar Agora" já
  não carimba tudo com a hora do clique nem escreve por cima da nuvem: junta
  registo a registo pela data real, apagar apaga. As versões velhas que um PC
  pôs na nuvem com esse botão a 8-12-2026 não ganham a um aparelho que já
  tem o registo (`resolveRemote` em `syncService.js`). Registos da nuvem que
  não abrem com o PIN passam a ser contados na mensagem.
- **v9.8.1:** no PC, clicar noutra janela e voltar não "escondia" a página,
  por isso a app não ia buscar nada. Agora vai buscar também ao voltar a ter
  o foco e de 2 em 2 min enquanto está à vista (no máximo 1× por 30 s).
- **v9.8.2:** em Config → sincronização, um quadro com a última ida à nuvem
  (hora, quantos vieram, quantos subiram, ou o erro) e quantos registos
  estão por enviar neste aparelho — para ver em cada aparelho onde pára.
- **v9.9.0:** a vista do dia ("toca para ver o teu dia") mostra as emoções
  de cada registo de bem-estar. A água aparece em ml certos (os registos
  antigos guardavam copos e saíam como "7 ml"). No demo, o dia de hoje tem
  exercício, sesta, pesagem e uma pausa, para se ver tudo o que a app guarda.
- **v9.10.0:** **Notas para mim** (Config → notificações): até 3 notas escritas
  por ti, cada uma com uma hora. O aviso no telemóvel diz só «Lembrete»; o texto
  aparece ao abrir a app, depois do PIN. Fica cifrado só neste aparelho, nunca
  vai para a nuvem e nunca usa localização. **Quanto pagaste** (opcional,
  desligado): ao encher o saco, um campo para o preço; o Histórico mostra o
  preço por grama e quanto custou o que se gastou entre pesagens (só mg
  medidos). Saíram 25 textos antigos que já não apareciam em lado nenhum, com
  linguagem de risco e elogio («De Risco», «gatilho validado», «Continua
  assim!»), para não voltarem por engano.
- **v9.10.1:** o preço passa do enchimento para as **Substâncias**: preço por
  grama da substância principal, escrito uma vez quando se compra, com a data
  a partir da qual vale (quando muda, junta-se outro e o passado fica com o
  antigo). O Histórico mostra «≈ X € (Y €/dia)» na linha do gasto entre
  pesagens, só com mg medidos e só se houver preço. Fica cifrado e nunca vai
  para a investigação.
- **v9.11.0:** **Notas para mim** completas. Cada nota mostra a data em que
  foi escrita e tem três botões: Ok · Editar · Já não faz sentido (apaga).
  Repete todos os dias ou só uma vez. Quando aparece: a uma hora (só ao abrir
  a app, por defeito, ou também com a app fechada, com o aviso «Lembrete»)
  e/ou **depois de registar um consumo**, com condições opcionais (a partir
  de uma hora, a partir do n.º uso do dia, ou se passou pouco tempo desde o
  anterior). Depois de registar, só aparece se o registo for feito até 30 min
  depois do consumo, no máximo uma vez por dia, e uns segundos depois de
  guardado: registar continua a ser um toque. Botão **«As minhas notas»** no
  Início. Só a hora das notas «com a app fechada» vai para a nuvem; o texto
  nunca.
- **v9.11.1:** Reflexão Geral com o mesmo critério das Metas e dos Padrões:
  um dia sem consumos só conta como zero se tiver outro registo; dias sem
  registo nenhum ficam de fora (e diz-se quantos). Antes contava a zero todos
  os dias desde o registo mais antigo, e um registo com a data errada um ano
  antes enchia as médias de centenas de «zeros». Um registo sozinho (o
  seguinte só 60+ dias depois) já não marca o início do período: aparece à
  parte, com a data e o tipo, para se poder corrigir no Histórico.
- **v9.11.2:** nas «últimas 24 horas» e «últimos 3 dias» aparece só a emoção
  principal de cada registo («Okay» → «Bem»), uma vez cada; as palavras todas
  continuam no Histórico.
- **v9.11.3:** sincronização: o que é registado sem rede e sobe mais tarde já
  chega aos outros aparelhos (cada registo leva a hora a que chegou à nuvem,
  `syncedAt`, só para saber o que ir buscar; a data real não muda). Na primeira
  sincronização lê tudo uma vez e recupera o que tinha ficado para trás.
  Início: o consumo acabado de marcar aparece logo no relógio.
- **v9.11.4:** Histórico: «Completar registos» conta só a partir do primeiro dia
  de uso (nada no próprio primeiro dia). Textos sem género fixo; o lema segue a
  forma escolhida nas Definições. Criar conta pede o email uma só vez.
- **v9.11.5:** segurança: peças de terceiros atualizadas (0 avisos no `npm
  audit`); o carteiro dos lembretes passa a ter versões fechadas
  (`scripts/package-lock.json`, `npm ci`). Nada muda no ecrã.
- **v9.11.6:** carteiro dos lembretes: o registo público de cada volta só tem
  totais (antes tinha uid, aparelho e tipo de lembrete); um lembrete perto da
  meia-noite já não se perde (até 2 h depois). `scripts/despertador.gs`:
  despertador gratuito opcional, por ligar.
- **v9.12.0:** acabou o modo «nunca bloquear», que guardava o PIN legível no
  aparelho. Quem o usava entra uma última vez, pode ver o PIN no aviso, e ao
  fechá-lo o PIN guardado apaga-se (passa a bloquear ao fim de 1 hora).
  Lembretes: cada abertura da app contava como um aparelho novo (desde julho);
  o número do aparelho passa a ser sempre o mesmo e as cópias apagam-se. Um
  aparelho cujo registo deixou de funcionar pede um novo ao abrir a app. Reflexão Geral: gasto aproximado do
  período, só com preço escrito e só com os dias medidos. Início: um consumo marcado
  logo ao abrir a app aparece de imediato no relógio. Reflexão Geral: botão
  «Ver este registo» que abre o Histórico no dia do registo sozinho.
- **v9.13.0:** limpeza. Saiu a análise do tom das notas (lista de palavras que se
  enganava; as notas ficam). Padrões → Comparar: as emoções passam a duas linhas
  no bem-estar (o pormenor está em Análises → Estado). Gatilhos: o bloco só
  aparece com registos antigos. O guia descreve os botões que existem hoje.
  Definições: interruptor para o aviso do bem-estar, agora mesmo só uma vez por dia.
  Interruptores: a bolinha estava fora do sítio (desligado parecia ligado).
- **v9.13.1:** guia: testagem de substâncias em Portugal passa a indicar só a
  Kosmicare (Lisboa).
- **v9.14.0:** Padrões com quatro separadores, cada um a responder a uma
  pergunta: Resumo · Quando · Quanto · Mudou? (antes: Dashboard, Comparar,
  Temporal, Estrutural). Metas numa linha cada, com barra neutra; uma só tabela
  «antes · agora · mudou?», que diz «não se sabe» quando pode ser acaso (as
  emoções, a variação da hora de deitar e o autocuidado passam a ter teste).
  Saíram «Padrões Identificados», o «Resumo» do Comparar e duas das três
  tendências de mg. Histórico → Tudo: cada registo aparece uma vez só, na lista
  por dias, que passa a mostrar também a intenção, a sesta e o mg antigo do ciclo.
- **v9.14.1:** a pergunta "esqueceste-te de pesar um enchimento?" deixou de
  viver só no Início antigo. Aparece logo a seguir a guardar a pesagem que
  fecha um período com muito menos mg por toque do que o normal (a pesagem já
  está guardada; nada fica à frente dela) e, enquanto não houver resposta, fica
  nessa pesagem em Histórico → Dosagens.
- **v9.14.2:** aviso a quem ainda usa o Início antigo («A de sempre»): vai
  sair numa das próximas versões e fica só o relógio. Dá para mudar já ou
  ficar por agora; em Config → Página inicial diz-se o mesmo.
- **v9.15.0:** revisão da app toda. **Novo:** apagar a conta e os dados
  (Config → Conta; pede a password, apaga nuvem, conta e aparelho; os resumos
  de investigação já enviados não se conseguem apagar e o ecrã diz porquê);
  aviso ao criar o PIN de que esquecê-lo é perder os dados; aviso de que um
  email inventado deixa de fora o «Esqueci a password». **Sai:** reflexão e
  pensamento deixam de contar como «por preencher»; ranking #1–#10 das emoções;
  nove frases do dia com tom de claque; alarmes («Atenção!», ⚠️) nos avisos das
  metas. **Muda de sítio:** guia e redução de danos passam a secção própria no
  topo das Definições; Comunidade vai para o fim; ferramentas do Histórico
  (completar, marcar dias) passam para depois da lista; «mudar metas» também
  nos Padrões; gatilhos (registos antigos) ficam recolhidos. **Textos:**
  «toques» passa a «consumos»; vírgula decimal nas Análises; «Esta semana»
  diz que a meta é por dia; ecrã da quantidade com a pesagem primeiro; textos
  de segurança iguais em todo o lado; fim do português do Brasil no ecrã do
  PIN. «Antes de consumir» (Impacto) diz numa frase quando não há dias sem
  consumo para comparar. Mudar o PIN continua sem existir: hoje só refazia os
  dados do aparelho e deixava a nuvem ilegível (ver PLANO-CHAVE.md).
- **v9.15.1:** versão inglesa sem bocados em português: erros de login e de
  PIN fácil, nomes das cores, «mg/dia» no gráfico, «Mostrar mais» e «Último
  consumo antes da meia-noite» no Histórico, gatilhos antigos nos ciclos,
  títulos dos documentos legais, «ml de água». Em inglês as horas de sono
  do Início usam ponto decimal. Por traduzir: o ecrã e o relatório de
  exportação, e os três documentos legais.
- **v9.15.2:** guia de redução de danos sem os dois números que não tinham
  fonte («um copo a cada hora», «pelo menos 2 horas entre doses»). A ideia
  fica: beber água com regularidade e dar tempo entre doses.
- **v9.16.0:** o Início antigo («A de sempre») saiu, como avisado na 9.14.2;
  fica só o relógio. Com ele saíram as novidades e as estratégias do Início
  (os registos guardados não se apagam e nenhum campo foi tirado). Exportar,
  relatório e ficheiros CSV também em inglês (em português ficam iguais).
  Documentos legais com tradução de cortesia em português (vale a versão
  inglesa); nos Termos saiu a referência a «engenharia inversa», que a
  Licença nunca teve. Guia: nova entrada «Mudar o PIN», com o caminho à mão (backup,
  apagar conta, conta nova, importar), testado de ponta a ponta.
- **v9.16.1:** guia de redução de danos: três frases sem fonte (sono e consumo
  impulsivo, espaçar e tolerância, adulterantes e emergências) trocadas por
  frases apoiadas em estudos (sono: Horigian 2026; intervalo: Farré 2015, com
  MDMA; testagem: Valente 2022, no Boom, e Maghsoudi 2021).
- **v9.16.2:** correção grave: ao trancar por inatividade a app apagava os
  registos do aparelho e, depois do PIN, só voltavam os mais recentes (os outros
  continuavam na nuvem). Trancar já não apaga nada, e cada aparelho relê a nuvem
  inteira uma vez para recuperar o que lhe falte.
- **v9.16.3:** disfarce: quando a app se tranca já aberta, volta à calculadora
  (antes mostrava o ecrã do PIN, com o nome da app).
- **v9.17.0:** metas: «quase» e «mais perto». Um dia que falhe por pouco aparece
  como «quase», a azul, no Início, nas bolinhas da semana e nos Padrões. Nunca
  conta como cumprido. A margem escolhe-se em cada meta (0 desliga; sugestão: 1
  consumo, 10% dos mg, 1 hora no sono, no deitar e no último consumo, 30 min no
  intervalo e no primeiro consumo). Nos Padrões, cada meta mostra «No início →
  agora»: a média das 4 semanas antes de a meta existir (ou as primeiras 4 dela)
  e a das últimas 4. «Mais perto da tua meta» só aparece quando a mudança vai no
  sentido da meta e se distingue do acaso; ao contrário, só os números; com
  poucos dias, «ainda não dá para saber». Os dias cumpridos contam-se como antes.
- **v9.17.1:** «mudou ou não?» com a mesma conta em toda a app. O «Mudou?», o
  «Está a mudar?» do mg e as duas Tendências eram cegos demais (não viam mudanças
  grandes); as comparações de períodos da Reflexão Geral eram crédulas demais
  (viam mudanças onde não havia). Agora usam todos o teste por blocos de dias:
  10 dias de cada lado e 30 no total (20 nas Tendências), senão «não se sabe».
  Na Reflexão Geral, uma semana contra outra deixou de se testar, e em Tudo
  comparam-se as últimas 2 semanas com as 4 antes. No relatório PDF, as setas de
  humor, energia e sono saíam ao contrário: corrigido, com teste e sem cor.
- **v9.17.2:** nos Padrões, o sono do «Mudou?» deitava fora as noites marcadas
  «Não dormi» (0 h) e mostrava uma média mais alta do que a real; um dia só com
  sesta contava como noite. Corrigido, com as regras das Metas e das Correlações.
  Os avisos do sono também saltavam a noite sem dormir e falavam da anterior. O
  texto do «Mudou?» diz agora «últimos 30 dias» em vez de «este mês».
- **v9.17.3:** uma sesta num dia em que não houve ciclo nenhum (só se acordou do
  sono principal depois da meia-noite) deixava de contar. Agora soma-se ao sono
  que fechou esse dia: no Início, no «Mudou?», nas Correlações, na Reflexão Geral
  e nos Sinais de hoje. A meta de sono continua a olhar só para a noite.
- **v9.17.4:** correções de contas. (1) Meta do último consumo: um "dia" com mais de
  36h entre acordares (ciclo por criar) empurrava a média do princípio horas para a
  frente e podia dar um «mais perto da tua meta» falso; agora fica fora da média dos
  dois lados. (2) O registo antigo sozinho deixou de contar como um dia de 0 consumos
  nos Padrões e como uma noite nas Análises (`strayFirstDay`). (3) «À vontade» e «às
  escondidas» são a mesma pergunta ao contrário: a Reflexão Geral conta-a uma vez.
  (4) «No início» passou a dizer o mês. Vírgulas em vez de pontos; «−0,0» saiu.
- **Padrões e Análises mais simples e mais visuais (v9.18.0, pedido da Teresa):**
  cada cartão diz primeiro a conclusão, depois um desenho, e a etiqueta «diferença
  clara» / «sem diferença clara»; as contas ficam numa seta. Nos Padrões: metas numa
  régua (meta, princípio, agora), relógio de 24 horas, dois gráficos separados para
  consumos e mg, o que mudou em cima. Saíram a Tendência (repetia o «Mudou?») e a
  ligação mg ↔ consumos. Nas Correlações saíram cinco perguntas que eram aritmética
  (ex.: mais horas a dormir → menos horas para consumir). **Impacto refeito**
  (`utils/aroundUse.js`): o humor compara-se pelo tempo desde o último consumo, com o
  corte no meio dos intervalos de cada pessoa, dentro do mesmo dia e descontando a
  hora (serve a quem consome de 2 em 2 horas); e «antes de dias com mais consumos»
  para quem consome todos os dias. Emoções: com muitas comparações, só se anuncia uma
  ligação se passarem mais do que a sorte costuma dar (`moreThanChance`). Sintomas e
  exercício escritos de maneiras diferentes contam juntos (`utils/sameText.js`; os
  registos não mudam). A Reflexão Geral mostra primeiro o que se vê com clareza, por
  temas.
- **Peças de terceiros atualizadas (v9.18.1):** 18 avisos de segurança do GitHub em
  cinco peças, 14 deles na `node-forge` (a que lê a chave do carteiro). Só versões
  novas dessas peças; nada muda nos ecrãs nem nos registos.
- **Intenção (opcional):** registar continua a ser um toque; depois aparece
  durante 5 s "＋ intenção" (ou "↺ igual" à última vez). "O que querias?" e,
  à volta do consumo: Onde · À vontade ou às escondidas · Com quem · Mistura ·
  De onde veio · Corpo · Via (a via habitual de cada substância define-se em
  Config → Substâncias; o consumo assume-a e só se muda quando é diferente). Também se edita no Histórico. Com o interruptor ligado
  (desligado por defeito), ao abrir a app pergunta uma vez "correu como
  querias?" sobre um consumo de há 3–36 h. Fica cifrado e **nunca vai para o
  modo investigação**. Nas Análises → Estado: "X de Y avaliados", por intenção.
  Em Config → Opções da intenção: esconder botões ou dar-lhes outro nome (só
  neste aparelho; os registos antigos não mudam).
- Registo de consumos passados (não abre o impulso) e marcação de dias
  "não registei" / atípicos (ficam fora das análises).

### Padrões
- **Resumo:** total, média por dia (só dias com registos), intervalo médio,
  "esta semana", metas (uma linha cada; toca para ver os dias), mapa de 90 dias
  e **Sinais de hoje**.
- **Quando:** a que horas (3 em 3h ou parte do dia), dias da semana, intervalos
  entre consumos e dia do mês (este só em "Tudo", a partir de 56 dias).
- **Quanto:** consumos e mg dia a dia, mg por dia medido (mínimo, média, máximo,
  dias por quantidade, está a mudar?) e semana a semana.
- **Mudou?:** este período e o anterior numa tabela só, a tendência de 30 dias e
  o autocuidado. Toca numa linha para ver quantos dias entraram e o p.
- **Sinais de hoje:** junta sono, humor, energia, autocuidado, craving,
  emoções, consumos de ontem e a média da última semana. Desde a v9.3.0 a
  pergunta é "este dia fica acima ou abaixo da tua última semana?" (e não
  "quantos consumos?"), para o nível que sobe e desce ao longo dos meses não
  esconder os outros sinais. Os pesos de cada sinal **aprendem-se com
  os dias da própria pessoa** e verificam-se só em dias que o modelo ainda não
  tinha visto (aprende com os mais antigos, testa nos mais recentes; mínimo
  30 + 20 dias). Com meta de consumos por dia, diz quantos dias com sinais
  parecidos ficaram acima da meta; sem meta, só descreve. Sem relação, diz que
  não se distingue do acaso e não arrisca. O porquê vem logo a seguir ao
  título; quando não preveem, o cartão fica numa linha ("os teus dias
  anteriores não preveem os consumos de hoje") e o resto em "Ver mais".
- **Bem-estar:** a data e a hora do registo são a primeira coisa do ecrã.

### Análises (períodos Hoje · Semana · Mês · Tudo)
- **Correlações:** uma pergunta de cada vez (ex.: "sono → consumo do dia
  seguinte"), com n, r e p. Mínimo de 20 dias; só pares de dias seguidos.
- **Estado:** bem-estar, emoções, dia da semana, exercício, sintomas e o
  cartão do Surfar o impulso.
- **Impacto:** humor e energia à volta de um consumo (2h antes → 4h depois),
  com "de N registos" e "pode ser acaso" debaixo de cada número; "Antes de
  consumir" compara os 2 dias antes de dias com e sem consumo ("X de Y dias").
- **Reflexão Geral:** resumo de tudo, escrito por regras (sem IA, nada sai do telemóvel), arrumado em blocos: os números do período; três caixas (distingue-se do acaso · não se distingue · ainda sem dados); cada relação que passou numa linha própria; o que falta fechado por defeito. Cores neutras (azul/cinzento), nunca verde/vermelho. Todos os testes da Reflexão Geral estão no texto de cima (`utils/synthesis.js`); os blocos de pormenor só descrevem. "Acima da meta" = mais do que a meta.

### Metas (escolhidas pela pessoa)
Reduzir frequência · reduzir mg · **manter consumos por dia** · **manter mg por
dia** · aumentar intervalo · primeiro consumo não antes de · limitar o último
consumo · horas de sono · deitar antes de.
Cada meta conta só desde o dia em que foi criada.

**Metas de manter** (v8.1.0): "por volta de X, com margem ± Y" (ex.: 6 ± 1
consumos por dia). Um dia cumpre se ficar entre X − Y e X + Y; os mg contam só
dias com mg medido. **Abaixo do intervalo não é falhar**: aparece a cinzento,
nunca com cor de aviso nem frase que empurre para consumir mais. Acima do
intervalo tem o tratamento das outras metas (amarelo/laranja, nunca vermelho).
No "Mudou?" não há veredicto de direção para estas metas — só "dentro / fora
do intervalo", a cinzento.

### Histórico
Registos agrupados por dia (consumos, ciclos, reflexões…), pesquisa e filtros,
total de mg por dia.

### Config
Modo de dados, PIN e bloqueio, **disfarce** (abre como calculadora),
**lembretes push**, temas (Riso por defeito e outros), idioma PT/EN,
exportação, substâncias. **Modo demo** com dados realistas, sem conta.
Na conta da investigadora aparece ainda **Investigação**: participação e
qualidade dos dados das fichas semanais, e o CSV (perguntas possíveis em
`PLANO-INVESTIGACAO.md`).
Só essa conta as pode ler (regra em `firestore.rules`, publicada à mão).

---

## Como a app evoluiu

**Fase 1 — Tracker simples**
Nascia como um diário de consumos de NEP: registo de mg, hora, notas. Local, sem cloud.

**Fase 2 — Local-First + Encriptação**
Migração para arquitectura local-first com IndexedDB. Encriptação AES-256-GCM client-side. Firebase só guarda blobs encriptados — zero-knowledge.

**Fase 3 — Bem-estar e contexto**
Adição de ciclos de sono, bem-estar diário, emoções, reflexões. A ideia era perceber o contexto de cada consumo, não só o consumo em si.

**Fase 4 — Análises e correlações**
Motor de correlações de Pearson para detectar automaticamente padrões. Coach tab com narrativa gerada a partir dos dados.

**Fase 5 — Metas, PWA e internacionalização**
Sistema de metas com acompanhamento diário. PWA instalável. Tradução completa para inglês (incluindo correlações, emoções, análises).

---

**Fase 6 — Honestidade estatística e redesenho (v6.5x → v7.x)**
Regra do elogio (cor e elogio só com meta), "a app tem de poder dizer não
sei" (mínimos de dados e p por permutação), mg só com pesagens reais,
"Sinais de hoje" verificados no histórico, Surfar o impulso com estatísticas,
bem-estar em dois toques, temas, Histórico agrupado por dia, menos caixas.

---

## Privacidade e Segurança

- **Encriptação AES-256-GCM** — todos os dados encriptados no dispositivo antes de saírem
- **PIN pessoal** — 4–6 dígitos, só o utilizador conhece; nunca enviado para nenhum servidor
- **PBKDF2** — derivação de chave com 100 000 iterações e salt único por utilizador
- **Local-First** — dados em IndexedDB, sincronizados com Firebase como backup encriptado
- **Zero-knowledge** — o Firebase guarda apenas `{ data: blob, iv: vector }`; ilegível sem o PIN
- **Anti-brute-force** — bloqueio progressivo após tentativas falhadas
- **Bloqueio configurável** — o PIN não persiste depois de fechar a app (o modo "nunca bloquear" acabou na v9.12.0)
- **Sem tracking comercial** — sem analytics, sem telemetria, sem venda de dados. (Os agregados anónimos de investigação são opcionais, só com consentimento explícito, e nunca incluem texto — ver `researchService.js`.)

---

## Tecnologias

- **React 19** + **Vite** + **TailwindCSS**
- **Firebase 10** (Firestore) — sync na cloud
- **IndexedDB via Dexie.js** — storage local
- **Web Crypto API** — encriptação AES-256-GCM + PBKDF2
- **i18next** — internacionalização PT/EN
- **Recharts** — gráficos
- **PWA** — instalável no telemóvel, funciona offline

---

## Estrutura do código

```
src/
├── components/
│   ├── modals/          # Modais (consumo, ciclo, emoções, reflexão, urge surfing…)
│   └── ui/              # Componentes reutilizáveis
├── constants/
│   └── emotions.js      # Emoções (PT/EN), famílias e género das palavras
├── contexts/
│   ├── AuthContext.jsx        # PIN, autenticação, bloqueio
│   ├── DataContext.jsx        # Dados da app
│   └── LocalDataContext.jsx   # IndexedDB + encriptação
├── db/
│   └── localDB.js             # Schema Dexie
├── services/
│   ├── analyticsService.js    # Correlações, metas, estatísticas
│   └── syncService.js         # Sync incremental Firebase
├── utils/
│   ├── encryption.js          # AES-256-GCM
│   ├── helpers.js             # Datas, fusos horários (getTodayKey, safeToISODate)
│   ├── stats.js               # Spearman/permutação: "não se distingue do acaso"
│   └── userStats.js           # Stats pré-calculadas (boot rápido)
├── views/
│   ├── HomeViewRefactored.jsx
│   ├── HistoryView.jsx
│   ├── PatternsView.jsx
│   ├── SettingsView.jsx
│   └── AnalysesView.jsx
│       analyses/
│       ├── AnalysesCoachTab.jsx       # General Reflections
│       ├── AnalysesCorrelacoesTab.jsx # Correlações
│       ├── AnalysesEstadoTab.jsx      # Bem-estar e gatilhos
│       └── AnalysesImpactoTab.jsx     # Impacto no bem-estar
└── locales/
    ├── pt.json
    └── en.json
```

---

## Desenvolvimento local

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # build para produção → docs/
```

Deploy via GitHub Actions (`main.yml`). Publicar = push **só** para os ramos de
produção (`claude/branch-naming-docs-CwjcE` e
`claude/user-experience-design-review-rmp9px`); ver CLAUDE.md.

---

## Variáveis de ambiente

```env
VITE_FIREBASE_API_KEY=
VITE_FIREBASE_AUTH_DOMAIN=
VITE_FIREBASE_PROJECT_ID=
VITE_FIREBASE_STORAGE_BUCKET=
VITE_FIREBASE_MESSAGING_SENDER_ID=
VITE_FIREBASE_APP_ID=
```

---

*Esta aplicação é uma ferramenta de redução de danos. Não promove o consumo de substâncias.*
