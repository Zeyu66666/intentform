// 自拟调试需求。两版共用本文件的逐题蓝图，不调用在线规划或搜索。
import { parseBlueprint } from "@intentform/schema";

const common = "单元测验，8题40分。4道单选各4分，2道填空各4分，2道简答各8分。题内给足文字与数据，不依赖配图。按各节由浅入深，基础、提升、综合、压轴各两题。";
const math = {
  title:"九年级数学二次函数", scope:"只用初中方法，考查性质、方程与应用。",
  points:{graph:"图像和性质",roots:"方程与交点",model:"实际问题建模"},
  rows:[
    ["graph","从顶点式直接读出对称轴"],
    ["roots","根据解析式直接判断图像是否经过指定点"],
    ["graph","判断一段配方解答中首个错误步骤", "完整列出有编号的推导，错误可独立定位"],
    ["roots","确定截取区间内抛物线与水平线的不同交点数", "给出有开闭区别的区间"],
    ["graph","比较闭区间内取值，填一个最值"],
    ["roots","综合两个零点的距离和已知点确定唯一的系数组合", "两项约束都须参与，填一个精确数值，允许等价分数或小数"],
    ["model","从经营记录选择可行方案并证明最优，必须处理整数限制", "给出可推定线性数量关系的记录、成本及营业约束",
      "用记录建立关系2分，识别约束2分，独立确定最优方案并证明4分"],
    ["roots","逆向确定使给定区间内恰有一个不同交点的全部参数值并证明完备", "参数控制抛物线的位置，边界和相切均有影响",
      "建立关系2分，找全分界3分，验证边界并排除漏解3分"],
  ],
};
const physics = {
  title:"高三物理电磁感应",scope:"学生学过电路与牛顿运动定律。说明单位、观察方向与必要的连接关系。",
  points:{flux:"磁通量和法拉第定律",lenz:"楞次定律",circuit:"感应电路",energy:"能量与实验"},
  rows:[
    ["flux","由线圈与匀强磁场的位置直接判断穿过单匝线圈的磁通量大小"],
    ["lenz","依据磁场增减判断感应磁场方向"],
    ["lenz","找出解释磁体靠近闭合线圈的一处推理错误", "给出有编号的原推理和磁极方位"],
    ["circuit","结合导体运动方向和回路连接判断电流的方向与大小"],
    ["flux","从分段磁通量数据计算指定时段的平均感应电动势大小","列明每个时刻单匝磁通量与匝数，空后印单位，允许等值小数"],
    ["energy","结合感应电路的电阻分配和时间变化求焦耳热之比","给出完整分段数据，填最简正整数比"],
    ["circuit","利用导轨棒的运动限制独立判断临界状态并验证其可达性", "装置、闭合回路、力和边界以文字给出，不列求解流程",
      "建立物理关系2分，找出临界条件3分，验证可达性与单位3分"],
    ["energy","用实验数据自行建立功率与速度的关系，排除另一种解释并论证适用条件","给出多组独立的恒速记录与两种待检验的物理解释，不明示判别公式",
      "建立关系3分，用数据辨别两种模型3分，论证适用条件2分"],
  ],
};

const levels=["basic","basic","standard","comprehensive","standard","comprehensive","advanced","advanced"];
function fixedPlan({title,scope,points,rows}) {
  const items=rows.map(([knowledgePoint,action,material,rubric],i)=>({
    number:i+1,section:i<4?1:i<6?2:3,score:i<6?4:8,type:i<4?"single":i<6?"fill":"short",
    difficulty:levels[i],knowledgePoint,action,...(material?{material}:{}),...(rubric?{rubric}:{}),
  }));
  const plan=parseBlueprint({
    kind:"quiz",title:title+"单元测验",totalCount:8,totalScore:40,
    sections:[{title:"单选题",count:4},{title:"填空题",count:2},{title:"解答题",count:2}],
    typeMix:{single:4,fill:2,short:2},difficultyMix:{basic:2,standard:2,comprehensive:2,advanced:2},
    knowledgePoints:Object.entries(points).map(([id,name])=>({id,name})),items,
    styleNotes:scope+"答案可复核，简答接受不同的正确解法，逐问列出评分要点。"
  });
  if(!plan.ok) throw new Error("invalid_plan");
  return {requirement:title+common+scope,blueprint:plan.blueprint};
}
export const pilotPlans={math:fixedPlan(math),physics:fixedPlan(physics)};
export const pilotSlots=[
  ["math","generate.v11"],["physics","generate.v12"],
  ["math","generate.v12"],["physics","generate.v11"],
];
