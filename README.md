# Escala operacional

🇧🇷 Português · [🇬🇧 English](README.en.md)

**Demonstração ao vivo:** https://zampieri01.github.io/First/ (dados fictícios, roda inteira no seu navegador)

> Na demonstração, entre como administrador (`admin`) ou como qualquer pessoa (`ana`, `bruno`, `gabi`, `marina`...). A senha de todos é `demo1234`. Nenhum e-mail é enviado de verdade e o botão **Reiniciar demonstração** devolve os dados ao estado original.

Sistema web de **escala mensal de turnos** para equipes de plantão. Cada pessoa entra com login e senha, vê o mês numa linha só e escolhe o turno de cada dia; os contadores atualizam **em tempo real** para todo mundo, e o administrador acompanha tudo numa grade parecida com uma planilha, que pode ser exportada para o Excel.

Foi construído em uso real, por uma equipe de cerca de 25 pessoas marcando os turnos de um mês, e o código aqui é o mesmo que roda lá. Todos os nomes e dados desta demonstração são inventados.

![Mês do usuário](docs/usuario-mes.png)

## O que o sistema faz

**Para quem marca os turnos**
- Uma linha só com todos os dias do mês; cada dia tem uma lista com os turnos disponíveis (M, T, P, R...).
- Contadores ao vivo por dia e por turno: o turno some da lista quando a meta fecha, ou pede confirmação para passar da meta (e fica destacado em vermelho e amarelo).
- Regras de jornada aplicadas na hora: folga obrigatória depois de um turno de pernoite (P), 48 horas de folga depois de 6 dias seguidos, combinação M + P no mesmo dia, limite de pedidos de folga (F) e de "necessidades" (NEC) por mês.
- Metas por pessoa: carga horária operacional (total − EAD − complementar), dias de final de semana e, para supervisores, dias trabalhados. O botão **Enviar** só libera quando as metas fecham, com avisos claros do que falta.
- **Modificar** reabre a escala; **Minha escala** mostra o que a pessoa escolheu depois de enviar, sem precisar reabrir.

**Para o administrador**
- Login único de administrador, protegido também pela permissão de edição da página.
- Trava geral de acesso (liberar ou fechar o login de todos) e meses liberados.
- Turnos e metas editáveis, inclusive **meta diferente por dia da semana** (por exemplo, nenhum reforço aos sábados e só 1 aos domingos).
- Cadastro de pessoas (operador ou supervisor), afastamentos com cálculo proporcional das metas e serviços de 24 h (SVC).
- **Escala geral**: grade tipo Excel só com as escalas enviadas, fim de semana em outra cor, letras vermelhas nas necessidades, supervisores primeiro e depois operadores, ordenados pelo número da pessoa. Exporta um `.xlsx` de verdade (montado à mão, sem biblioteca) ou copia as linhas para colar em outra planilha.
- **Alertas de turno acima da meta**: o botão "Enviar alertas" fica vermelho quando alguém envia a escala passando da meta. Logo abaixo dele, uma lista mostra **quantos turnos estão em conflito e em quais dias** (com a situação de cada um: esperando envio, pendente, já avisado ou pessoas sem e-mail).
- **Aviso por e-mail para quem está no turno cheio**: o cadastro de cada pessoa tem um campo de e-mail. Ao clicar no botão (ou quando a tarefa agendada das 8h roda), **as pessoas daquele turno** recebem um aviso de que ele está cheio, enviado pelo AgentMail; quem está em vários turnos cheios recebe um só e-mail. **Quem marcou o turno como necessidade (NEC) não recebe o aviso**: essas pessoas precisam muito do turno, então o e-mail vai só para quem não marcou NEC (se 3 das 7 pessoas de um turno de 6 marcaram NEC, saem 4 e-mails). O sistema **registra quem já foi avisado**, por pessoa e por turno, então cliques repetidos, recarregar a página ou a tarefa diária não reenviam nada. O administrador recebe um resumo com quem foi avisado, quem ficou de fora por ter marcado NEC, quem falhou e quem está sem e-mail.

![Escala geral do administrador](docs/admin-escala-geral.png)

![Botão de alertas do administrador](docs/admin-alertas.png)

## Como funciona por dentro

- **Um arquivo só**: HTML + JavaScript puro, sem framework e sem etapa de build ([`app/index.html`](app/index.html)).
- **Banco em tempo real** do runtime de Artifacts do Claude (capacidade `db`): cada turno de cada dia é um documento, e `onSnapshot` mantém todas as telas sincronizadas. As permissões são regras por caminho (por exemplo, `config/admin`, `alerts` e `contacts` só o administrador lê).
- **Reserva sem corrida**: duas pessoas pegando a última vaga ao mesmo tempo são resolvidas com uma trava curta (*lease*) por documento. Quem pega a trava relê o turno, confere a meta e só então grava; quem chega depois recebe "turno completo".
- **Senhas** guardadas só como hash PBKDF2-SHA256 (120 000 voltas, sal aleatório); a senha nunca é salva nem aparece no código.
- **E-mail** com a capacidade `mcp` (conector AgentMail da conta do administrador) e uma tarefa agendada que lê o banco e envia só quando há alerta. Os endereços das pessoas ficam em `contacts/{id}`, um documento que só o administrador consegue ler ou gravar, nunca na lista pública de usuários. A marcação de quem já foi avisado fica em `alerts/main`.
- **Sem repetir aviso**: cada envio grava a chave `pessoa|dia|turno` antes de qualquer outra coisa; a próxima conferência ignora as chaves já gravadas. Se um e-mail falha, só aquela pessoa continua pendente. A necessidade fica em cada membro do turno (`members.{id}.need`), e é ela que tira a pessoa da lista de e-mails.
- **Planilha `.xlsx`** gerada no navegador: o ZIP e o XML do Office Open são escritos à mão.

## Estrutura do repositório

| Pasta | O que tem |
|---|---|
| [`app/`](app/index.html) | O sistema completo, como é publicado |
| [`demo/`](demo/index.html) | A demonstração: o mesmo app + um "Claude de mentira" no navegador + dados fictícios |
| [`tests/`](tests) | Testes de ponta a ponta com Playwright (cerca de 600 verificações) e o simulador do banco |
| [`tools/`](tools) | Geram a semente de dados fictícios e montam a demonstração |
| [`docs/`](docs) | Capturas de tela |

## Rodar a demonstração e os testes

```bash
npm install                               # instala o Playwright
npx playwright install chromium           # navegador dos testes
python3 -m http.server 8765 &             # serve a raiz do repositório
open http://localhost:8765/demo/          # a demonstração

npm test                                  # roda os testes (precisa do servidor acima)
node tools/make-seed.js && node tools/build-demo.js   # refaz os dados fictícios e a demonstração
```

Os testes usam um simulador do banco do Claude ([`tests/mock.js`](tests/mock.js)): banco no IndexedDB, avisos entre abas e um conector de e-mail falso (que também simula falhas de envio). É o mesmo simulador que faz a demonstração funcionar fora do Claude.

## Observações

- Em produção o app precisa do runtime de Artifacts do Claude (é ele que fornece o banco, a identidade de quem edita a página e o conector de e-mail). Fora dele, só a demonstração roda.
- O login do administrador está em `ADMIN_LOGIN`, no começo do script; a senha fica no banco, como hash.
- Dados e nomes da demonstração são fictícios. Nenhum dado real da equipe está neste repositório.

## Licença

[MIT](LICENSE) © 2026 Fernando Barbosa Zampieri
