# Design System & UI/HUD Specification — Estilo Ace Combat 7 ("OS Militar In-World")

Este documento define as diretrizes visuais, tipografia, paleta de cores holográficas em camadas e componentes de interface para o projeto **Ace Web 3D** (Three.js + TypeScript), cobrindo as telas de **Briefing Tático**, **Hangar / Seleção de Aeronave e Armamento** e **HUD de Combate em Voo**.

---

## 1. Filosofia Visual ("In-World Military OS")

1. **Zero Caixas Sólidas Pesadas:** A interface não usa cards opacos ou bordas grossas. Toda a hierarquia é construída com **linhas finas de `1px`**, **eixos cruzados (crosshairs)**, **colchetes de metadados (`[ TAG ]`)** e **luz volumétrica em 3 camadas**.
2. **Brilho Óptico em 3 Camadas (Anti-Flat):** Nenhum elemento luminoso usa apenas uma cor sólida. Todo texto e linha ativa possui:
   - **Camada 1 (Núcleo / Core):** Tom pastel quase branco (`#D8FFE6` ou `#E8F9FF`) simulando emissão de fótons no centro do traço.
   - **Camada 2 (Inner Glow):** Cor primária saturada com raio curto (`2px`–`6px`).
   - **Camada 3 (Outer Bloom):** Halo difuso largo (`12px`–`20px`) com baixa opacidade (`0.30`–`0.45`).
3. **Legibilidade Contra Qualquer Fundo:** Em voo, blocos de texto sobre nuvens claras ou céu brilhante recebem um **backdrop radial esfumaçado escuro** (`rgba(0, 20, 10, 0.45)`), mantendo o contraste sem criar caixas visíveis.

---

## 2. Tokens de Cores (CSS Variables)

```css
:root {
  /* === MODO 1: HUD DE COMBATE EM VOO (Verde Fosforescente) === */
  --hud-core: #D8FFE6;
  --hud-primary: #2EFF75;
  --hud-dim: rgba(46, 255, 117, 0.42);
  --hud-glow-inner: rgba(46, 255, 117, 0.85);
  --hud-glow-outer: rgba(0, 210, 85, 0.38);
  --hud-backdrop: rgba(0, 22, 11, 0.48);

  /* === MODO 2: MENUS, BRIEFING & HANGAR (Ciano Holográfico) === */
  --os-core: #E8F9FF;
  --os-primary: #38C6FF;
  --os-dim: rgba(56, 198, 255, 0.35);
  --os-glow-inner: rgba(56, 198, 255, 0.80);
  --os-glow-outer: rgba(0, 145, 255, 0.35);
  --os-bg-deep: #050B12;

  /* === ESTADOS TÁTICOS E SELEÇÃO === */
  --state-danger-core: #FFD6D6;
  --state-danger: #FF2E2E;         /* Lock-On ativo, SHOOT, WARNING, PULL UP */
  --state-danger-glow: rgba(255, 46, 46, 0.65);

  --state-warning-core: #FFF3CC;
  --state-warning: #FFB800;        /* Seleção ativa no Hangar (âmbar/dourado), CAUTION */
  --state-warning-glow: rgba(255, 184, 0, 0.45);

  --state-ally: #38B6FF;           /* Esquadrão aliado (ALLY / MAGE / SPARE) */
}