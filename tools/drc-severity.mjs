#!/usr/bin/env node
/**
 * drc-severity — DRC 规则分级表（单一真源，所有门禁脚本共用）
 * 用法：import { classifySch, classifyPcb } from './drc-severity.mjs'
 *
 * 原则：分级不在各脚本里各写各的；未知规则一律 fail-closed 归 error。
 * 证据：2026-10-29 E2E 实测发现 GLOBALNETSHORTED 被 sch-gate 当 warn 放行
 * （EDA 返回 type=warn），但它是全局网短路，必须 error。
 */
export const SCH_RULES = {
  // 电气错误（EDA 标 warn 也强制升 error）
  GLOBALNETSHORTED: 'error',   // 全局网短路
  ONENETNAME: 'error',         // 同网多命名冲突
  NETNOSOURCE: 'error',        // 网络无来源
  // 设计缺陷（升 error：修完才放行）
  FLAGTONET: 'error',          // 旗标骑在导线上（旗标必须在线端点）
  // 版式/几何（出框 = 真的画在图框外，属错误）
  OBJECTOUTSIDESHEET: 'error', // 对象出图框
  SHOWFLOATING: 'warn',        // 浮空提示（与 G2 浮空脚检查互补）
  SHOWDANDLING: 'warn',        // 悬空导线（EDA 拼写即 SHOWDANDLING）
  CHECKFLOATPIN: 'warn',       // 浮空脚检查
  ATTRMATCHCODE: 'error',      // EDA 原始级别为 warn，采购身份冲突阻断交付（含阻容）
  CHECKNETLABEL: 'warn'
};

export const PCB_RULES = {
  'Clearance Error': 'error',  // 间距违规
  'Connection Error': 'info',  // 未连接（布一半的正常态，单独报数）
  'Netlist Error': 'error',
  'Board Outline': 'error'
};

/** 未知规则 → error（fail-closed） */
export function classifySch(rule) {
  return SCH_RULES[rule] ?? 'error';
}
export function classifyPcb(name) {
  return PCB_RULES[name] ?? 'error';
}
