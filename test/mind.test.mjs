import "./setup.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import {
  MIND_DEFAULTS,
  mindTuning,
  mindCapacity,
  useWeight,
  strainRatio,
  strainGain,
  clampStrain,
  availableCapacity,
  strainDecay,
  strainDecayPerRound,
  mindDebuff,
  atMindLimit,
  headacheLoad,
  headachePhrase,
  strainSourceFactor,
  grantSourceIsImplant,
  heldWeight,
  mindView
} from "../module/magic/mind-rules.js";

test("capacidade = Magia base × 2 + nível da Manipulação × 10, com piso", () => {
  assert.equal(mindCapacity({ magicBase: 12, manipulationLevel: 5 }), 74);
  assert.equal(mindCapacity({ magicBase: 12, manipulationLevel: 0 }), 24);
  assert.equal(mindCapacity({ magicBase: 0, manipulationLevel: 0 }), MIND_DEFAULTS.capacityFloor);
  assert.equal(mindCapacity({ magicBase: 10, manipulationLevel: 2 }, { magicFactor: 3, manipulationFactor: 5 }), 40);
});

test("o peso de uma Habilidade pronta é 30% do tamanho; o circuito pesa a complexidade inteira", () => {
  assert.equal(useWeight({ size: 25 }), 7.5);
  assert.equal(useWeight({ size: 100 }, { weightPercent: 50 }), 50);
  assert.equal(useWeight({ kind: "circuit", complexity: 18, size: 999 }), 18);
});

test("o quadrado: 1% cem vezes cansa muito menos do que 70% dez vezes", () => {
  const capacity = 100;
  const small = strainGain({ weight: 1, capacity });
  const big = strainGain({ weight: 70, capacity });
  assert.equal(small, 0.005);
  assert.equal(big, 24.5);
  assert.ok(small * 100 < big * 10, `${small * 100} deve ser menor que ${big * 10}`);
  assert.ok(small * 100 < 1);
});

test("Desgaste por uso = F × capacidade × p²", () => {
  assert.equal(strainGain({ weight: 10, capacity: 50 }), 0.5 * 50 * 0.2 * 0.2);
  assert.equal(strainGain({ weight: 10, capacity: 50 }, { strainFactor: 1 }), 2);
  assert.equal(strainGain({ weight: 0, capacity: 50 }), 0);
  assert.equal(strainRatio(5, 0), 1);
  assert.equal(strainRatio(0, 0), 0);
});

test("o Desgaste fica entre 0 e a capacidade; o que sobra desconta o que as Ativas seguram", () => {
  assert.equal(clampStrain(150, 100), 100);
  assert.equal(clampStrain(-3, 100), 0);
  assert.equal(availableCapacity({ capacity: 100, strain: 35 }), 65);
  assert.equal(availableCapacity({ capacity: 100, strain: 35, held: 15 }), 50);
  assert.equal(availableCapacity({ capacity: 100, strain: 95, held: 20 }), 0);
  assert.equal(heldWeight([2.5, 4, -1, 0]), 6.5);
});

test("a mente volta do Desgaste cheio em 3 horas de jogo, no mesmo ritmo em combate, e nunca abaixo de 0", () => {
  // 3 h = 1800 rodadas de 6 s: por rodada cai capacidade ÷ 1800.
  assert.equal(strainDecayPerRound(90), 0.05);
  assert.equal(strainDecay({ strain: 90, capacity: 90, rounds: 1800 }), 0);
  assert.equal(strainDecay({ strain: 90, capacity: 90, rounds: 900 }), 45);
  assert.equal(strainDecay({ strain: 90, capacity: 90, rounds: 10 }), 89.5);
  assert.equal(strainDecay({ strain: 90, capacity: 90, rounds: 600 }, { recoveryHours: 1 }), 0);
  assert.equal(strainDecay({ strain: 35, capacity: 100, rounds: 1 }, { recoveryHours: 0 }), 0);
  assert.equal(strainDecay({ strain: 0, capacity: 100, rounds: 5 }), 0);
});

test("a Magia perde proporcional ao Desgaste e vai a 0 com o Desgaste na capacidade", () => {
  assert.equal(mindDebuff({ magicBase: 12, strain: 0, capacity: 100 }), 0);
  assert.equal(mindDebuff({ magicBase: 12, strain: 50, capacity: 100 }), 6);
  assert.equal(mindDebuff({ magicBase: 12, strain: 100, capacity: 100 }), 12);
  assert.equal(mindDebuff({ magicBase: 12, strain: 300, capacity: 100 }), 12);
  assert.equal(mindDebuff({ magicBase: 0, strain: 50, capacity: 100 }), 0);
});

test("o limite: Desgaste na capacidade trava o que conta", () => {
  assert.equal(atMindLimit({ strain: 99.9, capacity: 100 }), false);
  assert.equal(atMindLimit({ strain: 100, capacity: 100 }), true);
  assert.equal(atMindLimit({ strain: 0, capacity: 0 }), false);
});

test("as faixas da dor de cabeça", () => {
  assert.equal(headachePhrase(headacheLoad(7, 100)), "");
  assert.equal(headachePhrase(0.7), "");
  assert.equal(headachePhrase(0.71), "uma pressão nas têmporas");
  assert.equal(headachePhrase(0.9), "uma pressão nas têmporas");
  assert.equal(headachePhrase(0.91), "uma dor de cabeça forte");
  assert.equal(headachePhrase(1), "uma dor de cabeça forte");
  assert.equal(headachePhrase(1.01), "a cabeça parece rachar");
  assert.equal(headachePhrase(headacheLoad(5, 0)), "a cabeça parece rachar");
  assert.equal(headachePhrase(headacheLoad(0, 0)), "");
});

test("quem conta: mágico 100%; tecnologia só de implante, a 50%; o resto não", () => {
  assert.equal(strainSourceFactor({ magic: true }), 1);
  assert.equal(strainSourceFactor({ magic: true, tech: true }), 1);
  assert.equal(strainSourceFactor({ tech: true, fromImplant: true }), 0.5);
  assert.equal(strainSourceFactor({ tech: true, fromImplant: true }, { techPercent: 25 }), 0.25);
  assert.equal(strainSourceFactor({ tech: true, fromImplant: false }), 0, "placa fora do corpo não conta");
  assert.equal(strainSourceFactor({ magic: false, tech: false, fromImplant: true }), 0, "físico não mágico não conta");
  assert.equal(strainSourceFactor({}), 0);
});

test("a origem de uma Habilidade concedida: implante conta, placa fora do corpo e corpo nativo não", () => {
  const lookup = { isBodyPart: id => id === "part1", itemIsImplant: id => id === "arm1" };
  assert.equal(grantSourceIsImplant("device:part1~mod9:prog1", lookup), true, "programa numa placa dentro de um implante instalado");
  assert.equal(grantSourceIsImplant("device:rifle1:prog1", lookup), false, "programa numa placa de fuzil");
  assert.equal(grantSourceIsImplant("device:arm1:prog1", lookup), true, "a placa é o próprio Item implante");
  assert.equal(grantSourceIsImplant("part1:0", lookup), true, "modificação instalada numa Parte do Corpo");
  assert.equal(grantSourceIsImplant("other:0", lookup), false);
  assert.equal(grantSourceIsImplant("arm1", lookup), true, "Item implante equipado");
  assert.equal(grantSourceIsImplant("sword1", lookup), false);
  assert.equal(grantSourceIsImplant("", lookup), false, "Skill sem fonte (do corpo ou da Espécie)");
});

test("a janela do Mestre: larguras da barra e a Magia de → para", () => {
  const view = mindView({ capacity: 100, strain: 35, held: 10, magicBase: 12 });
  assert.equal(view.strainPercent, 35);
  assert.equal(view.heldPercent, 10);
  assert.equal(view.freePercent, 55);
  assert.equal(view.available, 55);
  assert.equal(view.magicBase, 12);
  assert.equal(view.magicNow, 12 - 4);
});

test("números inválidos das opções caem no padrão", () => {
  assert.deepEqual(mindTuning({ weightPercent: "x", strainFactor: -2, recoveryHours: 5 }), { ...MIND_DEFAULTS, recoveryHours: 5 });
});
