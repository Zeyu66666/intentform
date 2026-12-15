/** 在同一个隔离的 mock 教师草稿中，核对试判、答案保护和三种可编辑图。 */
export async function checkEditableFigures({ page, must, waitFor, artifacts, desktop, mobile }) {
  const tap = async (id) => {
    const target = await page.tap(`[data-testid="${id}"]`);
    must(target.ok, `不能操作 ${id}`);
  };
  const put = async (id, value) => {
    const result = await page.evaluate(`return setValue('[data-testid="${id}"]',${JSON.stringify(value)});`);
    must(result.ok, `无法填写 ${id}`);
    await waitFor(() => page.evaluate(`return byTestId('${id}')?.value === ${JSON.stringify(value)};`),id);
  };
  const check = (expr, message) => waitFor(() => page.evaluate(`return !!(${expr});`),message,10_000);
  const capture = async (target,name) => {
    await page.evaluate(`byTestId('${target}').scrollIntoView({block:"center"});return document.fonts.ready.then(()=>true);`);
    artifacts.push(await page.screenshot(name + ".png"));
  };
  const generate = async (text, template) => {
    await put("edit-stem",text);
    await check("!byTestId('figure-ready')","上一份题干的候选已失效");
    await tap("figure-generate");
    await check(`byTestId('figure-controls-${template}') && byTestId('figure-preview-img')?.naturalWidth > 0`, template+" 预览");
    must(await page.evaluate(`return byTestId('figure-protection') !== null &&
      !byTestId('figure-annotations-details') && !byTestId('figure-alt') &&
      !byTestId('figure-adopt').disabled;`), template+" 受保护题只保留可采用的文字和图形");
  };

  await put("figure-intent","");
  must((await page.evaluate(`return setSelectAt('[data-testid=fill-mode-1]',0,'rational');`)).value === "rational",
    "教师可选择等值分数或小数");
  await check("byTestId('try-fill')","填空试判区");
  must((await page.tap('[data-testid="try-fill"] > summary')).ok,"打开本地试判");
  for (const [value,expected] of [["10/2","判对"],["11/2","判错"]]) {
    await page.evaluate(`return setValue('[data-testid=try-fill] input','${value}');`);
    await check(`byTestId('try-fill').textContent.includes('${expected}')`,"试判 "+value);
  }
  await page.tap('[data-testid="try-fill"] > summary');

  await generate("已知二次函数 $y=(x-2)^2+3$，求顶点坐标。","m01");
  must(await page.evaluate(`return byTestId('figure-param-showCoordinates').disabled &&
    byTestId('figure-param-showVertex').disabled && byTestId('parabola-check').textContent.includes('(2, 3)');`),
  "教师能验算顶点，不能把答案标在图里");
  await put("figure-param-c","5");
  await check("byTestId('figure-adopt').disabled && byTestId('figure-mismatch')","改系数会提示图文冲突并等待重绘");
  await put("figure-param-c","7");
  await check("!byTestId('figure-mismatch') && !byTestId('figure-adopt').disabled","恢复原式后允许采用");
  await capture("figure-preview-paper","qa-quadratic");

  const segments = "已知分段函数 $f(x)=\\begin{cases}2x+1,&-2\\le x<0\\\\-x+3,&0\\le x\\le 3\\end{cases}$，求值域。";
  await generate(segments,"m02");
  must(await page.evaluate(`return byTestId('figure-param-seg-end-open').checked &&
    !byTestId('figure-param-seg-2-start-open').checked;`),"分段端点开闭正确");
  await tap("figure-param-seg-end-open");
  await check("byTestId('figure-spec-error') && byTestId('figure-rerender').disabled","同一横坐标不能对应两个不同的函数值");
  await tap("figure-param-seg-end-open");
  await tap("figure-param-seg-split");
  await check("byTestId('figure-param-seg-3') && !byTestId('figure-mismatch')","等价拆分保留原函数");
  await tap("figure-rerender");
  await check("!byTestId('figure-adopt').disabled && !byTestId('figure-source')","分段函数重绘后才能采用");
  await capture("figure-controls-m02","qa-piecewise");

  await page.cdp.send("Emulation.setTouchEmulationEnabled",{enabled:true});
  await page.viewport(mobile);
  await generate("速度—时间图像为依次连接 (0 s,4 m/s)、(2 s,12 m/s)、(6 s,-4 m/s) 的折线，求全程位移与路程。","p07");
  await check("byTestId('motion-check').textContent.includes('位移 32 m') && byTestId('motion-check').textContent.includes('路程 36 m')",
    "速度跨零时位移与路程分别验算");
  must(await page.evaluate(`return byTestId('figure-param-show-area').disabled &&
    byTestId('figure-param-annotate-segments').disabled;`),"运动题不暗示积分或加速度");
  await capture("motion-editor-canvas","qa-motion-mobile");
  must(await page.evaluate(`const canvas = byTestId("motion-editor-canvas").getBoundingClientRect();
    const r=byTestId('motion-point-1').getBoundingClientRect();
    return canvas.top >= 0 && canvas.bottom < byTestId("edit-diff").getBoundingClientRect().top &&
      document.documentElement.scrollWidth <= ${mobile.width} && window.innerWidth === ${mobile.width} &&
      document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)?.getAttribute("data-testid")==="motion-point-1";`),
    "移动端运动画布可见且折点未被标题或改动条遮挡");
  const cursor = await page.evaluate(`const el=byTestId('motion-point-1'), r=el.getBoundingClientRect();
    return {x:r.left+r.width/2+4,y:r.top+r.height/2-4,top:el.ownerSVGElement.getBoundingClientRect().top};`);
  try {
    for (const [type,dy] of [["touchStart",0],["touchMove",22],["touchMove",31],["touchEnd",0]]) {
      await page.cdp.send("Input.dispatchTouchEvent",{type,
        touchPoints:type === "touchEnd" ? [] : [{id:1,x:cursor.x,y:cursor.y+dy}]});
    }
    await check("Number(byTestId('motion-y-1').value)>4 && Number(byTestId('motion-y-1').value)<6 && Number(byTestId('motion-t-1').value)===2 && " +
      "byTestId('figure-mismatch') && byTestId('figure-adopt').disabled",
      "触屏拖动折点同时更新数值和图文提示");
    artifacts.push(await page.screenshot("qa-motion-drag.png"));
    must(await page.evaluate(`return Math.abs(byTestId("motion-editor-canvas").getBoundingClientRect().top - ${cursor.top})<1;`),
      "拖动期间图文冲突提示不能推走画布");
  } finally {
    await page.cdp.send("Emulation.setTouchEmulationEnabled",{enabled:false});
    await page.viewport(desktop);
  }
  // 继续检验普通配图的手动标注及跨版本配方。此处对称轴已直接给出，所求为 5。
  await put("edit-stem","已知二次函数 $y=(x-2)^2+3$，对称轴为 $x=2$。填写 $x=3$ 时函数值与 1 的和。");
  await check("!byTestId('figure-ready')","清除过期折线");
  return { localTrial:true, protectedVertex:true, splitAndRender:true, touchDrag:true };
}
