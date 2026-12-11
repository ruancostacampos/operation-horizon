# LEVEL_01_DESIGN.md — Especificação da Missão 01 ("Operation First Light")

## 1. Geografia e Posicionamento Inicial
- **Spawn do Jogador:** Posição `(0, 1200, 3500)` apontando para o Norte (`-Z`), velocidade inicial de cruzeiro (`420 km/h`).
- **Base Costeira / Vale (Zona Alvo 1):** Localizada a `~4.500m` à frente do spawn `(0, terrainHeight, -1000)`, cercada por montanhas laterais formando um corredor natural de ataque.

## 2. Máquina de Estados da Missão (`MissionManager.ts`)
A fase é dividida em 3 fases sequenciais sem telas de carregamento entre elas:

### Fase 1: `GROUND_STRIKE` (Alvos Estáticos)
- **Spawns:**
  - `2x RADAR` (Alvo `TGT` prioritário, HP: 100)
  - `2x BUNKER` (Alvo `TGT` prioritário, HP: 150)
  - `2x SAM_SITE` (Alvo `TGT` prioritário, dispara 1 míssil lento a cada 18s se o jogador chegar a `< 2200m`)
  - `4x FUEL_TANK` (Alvos secundários não obrigatórios; ao explodir, causam `150` de dano em raio de `120m` nos alvos vizinhos)
- **Condição de Avanço:** Todos os 6 alvos `TGT` destruídos -> dispara banner `MISSION UPDATED` + áudio de alerta e inicia a Fase 2.

### Fase 2: `AIR_INTERCEPT` (Combate Aéreo Introdutório)
- **Spawns:** `3x Caças Inimigos` (`BANDIT-1`, `BANDIT-2`, `BANDIT-3`) surgindo a `3500m` de distância em altitude `1500m`.
- **Comportamento da IA (Nível Iniciante):**
  - Velocidade moderada (`380–460 km/h`), taxa de curva limitada para permitir que o jogador acompanhe a mira.
  - Alternam entre perseguir o jogador e voar em linha reta por `4s` após cada curva.
- **Condição de Avanço:** Os 3 caças abatidos -> inicia a Fase 3.

### Fase 3: `FINAL_TARGET` (Clímax da Missão)
- **Spawns:** `1x Bombardeiro Pesado / Líder` (`ALPHA-1`, HP: 300 — requer 3 mísseis ou rajadas combinadas) + `1x Escolta`.
- **Condição de Vitória:** Destruição de `ALPHA-1` -> ativa `slowMotion` (`0.35x`) por `1.5s`, exibe faixa central `MISSION ACCOMPLISHED`, toca `mission_accomplished.ogg` e abre o resumo de pontuação (Tempo, Alvos Destruídos, Bônus).

## 3. Recompensas e Feedback de Ritmo
- **Rádio Tático (HUD Superior):** Exibir legenda discreta de 3 segundos a cada mudança de fase ou evento importante (primeiro abate, explosão em cadeia, chegada de reforços).
- **Bônus de Voo Rasante:** Se `RALT < 80m` e `SPEED > 500`, somar `+10 PTS/seg` com indicador discreto `LOW ALTITUDE`.