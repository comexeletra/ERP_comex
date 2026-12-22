# Tarefa: cartão de ETD calculado e aviso de confirmação depois do planejado

## Objetivo
O resumo do IP ganha o cartão ETD, calculado como as outras estimativas, e cada um dos três cartões (ETD, ETA, ETE) avisa quando o valor confirmado ficou depois do planejado.

Decisões do usuário (2026-12-22): o ETD calculado é o prazo do T3 do End to End; o "planejado" é o plano original em cadeia.

## Requisitos
1. **ETD planejado** = data de envio da PO + dias do T3 (Não MTS 45, MTS 30, os do conjunto de metas em vigor para a data de necessidade do item, como `calculateE2e`). Num IP com vários itens vale o mais tardio; item sem envio da PO ou sem tipo de demanda não conta. Sem nenhum item válido, sem ETD planejado.
2. **ETA planejado** = ETD planejado + 55 dias (modal marítimo) ou + 10 (demais modais), como `shipmentDates`; **ETE planejado** = ETA planejado + 10.
3. O resumo do IP (`calculateProcess`) devolve `etd` e `etdSource` (`confirmed` quando o ETD está digitado no IP, senão `calculated` a partir do planejado), e para cada um dos três `etdPlanned`/`etaPlanned`/`etePlanned` e `etdDelayDays`/`etaDelayDays`/`eteDelayDays`. O atraso só existe quando o valor está confirmado (ETD digitado, ETA confirmada, ETE confirmada) e é a diferença em dias para o planejado; fica `null` quando o confirmado é igual ou anterior ao planejado ou falta um dos lados.
4. `eta`, `ete` e as demais datas do resumo não mudam de valor (o ETA continua partindo do ETD digitado, sem ETD não há ETA), para não alterar o End to End nem o Pós Embarque.
5. Tela: cartão **ETD** antes do ETA, com data dd/mm/aaaa e origem (calculada ou confirmada). Em ETD, ETA e ETE, quando há atraso, o cartão fica destacado em cor de alerta e mostra "Confirmada N dia(s) depois do planejado (dd/mm/aaaa)". Textos nos três dicionários.
6. O resumo aparece na tela do IP e na tela da PO: as duas rotas passam os itens do IP e as metas do T3.

## Restrições
- Só leitura: nada novo é gravado; sem migration. Datas ISO na API, dd/mm/aaaa na tela.
- `lib/` da web não importa valores de outros `lib/`; os textos recebem `m: Messages`.
- Cartões no padrão `e2e-status-step-tile is-static`.

## Critérios de aceite
1. ETD planejado: PO enviada em 2026-02-10, Não MTS, devolve 2026-03-27; MTS devolve 2026-03-12; dois itens com envios diferentes usam o mais tardio; sem envio, nulo.
2. ETA/ETE planejados em cadeia (+55/+10 marítimo, +10/+10 demais modais).
3. ETD digitado 2026-04-05 contra o planejado 2026-03-27 devolve `etdDelayDays` 9 e `etdSource` `confirmed`; digitado igual ou antes, `null`; sem ETD digitado, `etdSource` `calculated` e atraso `null`.
4. ETA confirmada e ETE confirmada depois do planejado devolvem `etaDelayDays` e `eteDelayDays`; as não confirmadas, `null`.
5. `eta`, `ete`, `transitDays` e `storageDueDate` mantêm os valores atuais (testes existentes passam sem mudança).
6. Tela: o cartão ETD existe, o aviso aparece só com atraso, nos três idiomas.

## Fora do escopo
- Mudar o cálculo do ETA/ETE do Follow Up e do End to End.
- Atraso do ETA "calculado" por causa de um ETD confirmado tarde (só valores confirmados avisam, como pedido).
- Notificação fora do cartão (e-mail, alerta do painel).

## Plano
1. Testes da API de `calculateProcess` (vermelhos), depois a implementação em `followup-calculations.ts` e a passagem dos itens nas duas rotas de `followup.ts`.
2. Testes da web (tipo do resumo, textos, cartão), depois `IpCalculatedSummary` e os dicionários.
3. Ciclo completo, commits, push e release da API HML (rota alterada), com ensaio de leitura contra o HML.
