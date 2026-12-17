# Tarefa: HML limpo para testar o processo T0–T5 (2026-12-17)

## Objetivo

Deixar o banco de homologação (`erp_po_totvs_hml`) sem dados operacionais, para rodar uma importação do começo ao fim (T0 a T5) como na vida real, e poder conferir em cada etapa o que ficou gravado, comparando com o esperado e com o estado anterior.

## Requisitos

1. Backup completo do HML, com conferência por restauração (padrão de `deploy/hostinger/backup-erp-db.sh`, apontado para o HML). É o plano de volta.
2. Apagar só os dados operacionais, na mesma lista que `import-follow-up-workbook.py --wipe-simulation` já apaga (SCs, POs, itens, IPs, alocações, documentos, custos, observações de linha e preço), o que leva junto T0 e estimativas de desembaraço. Mantém cadastros (produtos, fornecedores, NCM, alíquotas, ICMS), usuários, papéis, cargas de referência e, por decisão do usuário (2026-12-17, para não refazer a qualidade), as linhas de origem da carga (`migration.source_row`), as pendências de qualidade (`migration.data_issue`, 44 abertas, nenhuma revisada), as revisões (`quality_review`) e as isenções (`quality_rule_waiver`). Sem a parte `--replace-previous-load`.
3. Manter o backup restaurado num banco separado, só leitura, para consulta do estado anterior.
4. Um script de "foto" que, depois de cada etapa, grave contagens e registros-chave num relatório datado, para comparar antes e depois, etapa por etapa.
5. Um roteiro de teste T0–T5: tela, quem faz, o que preencher e o que conferir em cada etapa.
6. O roteiro cobre também **todo o ciclo de vida da PO** (pedido do usuário, 2026-12-17): ACTIVE → encerrar (CLOSED) → reabrir; ACTIVE → cancelar (CANCELLED) → reativar; ACTIVE → excluir da carteira (DELETED) → restaurar; com os bloqueios (cancelar e excluir exigem 0 alocações ativas, `PO_HAS_ACTIVE_ALLOCATIONS`; encerrada não aceita alteração; reativar e restaurar exigem `purchase-orders.lifecycle.manage`, Master e Administrador), a remoção de item, a reimportação pela planilha TOTVS e o ciclo do IP (encerrar, reabrir, excluir, restaurar). Cada transição pede motivo e deixa auditoria.

## Restrições

- Só HML. Confirmar `erp_po_totvs_hml` (nunca `erp_po_totvs_test`, que é produção) antes de cada consulta ou escrita.
- Ensaiar a limpeza com ROLLBACK antes de gravar. Scripts longos na VPS rodam com `setsid nohup`, gravados em arquivo (não por stdin).
- Banco da VPS compartilhado e sem swap: scripts Node com `--max-old-space-size=256`; o banco de consulta separado é restaurado fora de horário de uso e removido se a VPS ficar sem espaço.
- Sem tocar em variáveis da Vercel nem na configuração da VPS.

## Critérios de aceite

- Backup existe, tem SHA-256 registrado e restaura sem erro.
- Após a limpeza, as tabelas operacionais têm 0 linhas e as de cadastro mantêm a contagem anterior.
- O banco de consulta tem as contagens do backup e recusa escrita.
- A foto roda no HML limpo e produz o relatório; rodada duas vezes seguidas, produz o mesmo resultado.
- A plataforma abre e as telas responsam vazias, sem erro.

## PO de teste (escolhida pelo usuário a partir de consulta ao HML, 2026-12-17)

- **PO 022822** (HEXING, Não MTS, importadora Eletra, analista Gabriela), dividida em dois IPs, cada um com uma linha: linha 1 `5134001820` (transceiver, 177 un, CNY 117,17) no IP `NH-003/2026`; linha 2 `5901017704` (grampo/ferramenta, 250 un, CNY 243,70) no IP `NH-004/2026`. SC 014213, marítimo (NGB → PEC), os dois IPs entregues.
- Escolhida entre 97 POs com mais de um IP por ser pequena, 100% distribuída, recente e ter todas as datas de T0 a T5 e invoice, NF e DUIMP nos dois IPs. Os valores históricos são o gabarito da comparação; o banco de consulta guarda o original.
- Os totais de invoice do histórico (CNY 77.798,16 e 1.826.953,69) são do IP inteiro, que leva outras POs; no teste, a invoice só tem as linhas desta PO (CNY 20.739,09 e 60.925,00).

## Fora do escopo

Alterar código da plataforma, migrations, produção, ou copiar dados de negócio de produção para o HML.

## Abordagens consideradas

- **Escolhida:** backup + limpeza reaproveitando a lista do carregador + banco de consulta restaurado + script de foto. Reusa o que já foi validado em 2026-11-12 e 2026-12-14.
- Descartada: truncar tudo, inclusive cadastros. Impede criar PO sem recarregar o cadastro.
- Descartada: guardar o histórico num schema dentro do mesmo banco. Mistura com o HML e aumenta o risco de uma consulta errada.

## Plano

Detalhado na skill de planos, depois da aprovação deste desenho.
