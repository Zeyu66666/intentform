/** 在同一个隔离的 mock 教师草稿中，核对试判、答案保护和四种可编辑图。 */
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

  const trial = async (value, expected) => {
    const opened = await page.evaluate("return byTestId('try-fill').open");
    if (!opened) await page.tap('[data-testid="try-fill"] > summary');
    await page.evaluate(`return setValue('[data-testid=try-fill] input',${JSON.stringify(value)});`);
    await check(`byTestId('try-fill').textContent.includes('${expected}')`,"核对实际判分 "+value);
  };
  const selectMode = async mode => {
    await page.evaluate(`return setSelectAt('[data-testid=fill-mode-1]',0,'${mode}');`);
    await check(`byTestId('fill-mode-1')?.value === '${mode}'`,"切换判分方式 "+mode);
  };
  await put("edit-stem","计算结果为____，只允许填写分数。");
  await put("edit-answer-fill","1/2");
  await selectMode("rational");
  await check("byTestId('suggest-fill-1')?.textContent.includes('只收分数')","只接受分数时提醒收紧判分");
  await tap("suggest-fill-1");
  await trial("0.5","判错");
  await trial("1/2","判对");
  await trial("2/4","判对");
  await put("edit-stem","计算结果为____，请写成最简分数。");
  await check("byTestId('suggest-fill-1')?.textContent.includes('只收最简分数')","需要约分时给出单独的判分方式");
  await tap("suggest-fill-1");
  await trial("2/4","判错");
  await trial("0.5","判错");
  await trial("1／2","判对");
  await put("edit-stem","计算位移为____，正号不能省略。");
  await put("edit-answer-fill","+2 m");
  await selectMode("decimal");
  await check("byTestId('suggest-fill-1')?.textContent.includes('正负号')","提示正号要求");
  await tap("suggest-fill-1");
  await trial("2 m","判错");
  await trial("+2.0 m","判对");
  await page.tap('[data-testid="try-fill"] > summary');
  await put("edit-answer-fill","5");
  await selectMode("rational");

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

  // 检查实际送往图片的 SVG，不把教师可见的调参输入框当成学生读到的内容。
  const opticalImage = async () => page.evaluate(`
    const img = byTestId("figure-preview-img");
    const svg = decodeURIComponent(img.src.slice(img.src.indexOf(",")+1));
    const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
    return {labels:doc.documentElement.textContent, alt:img.alt,
      shaded:svg.includes('url(#p06-dense-hatch)'), arrows:doc.querySelectorAll('polygon').length};
  `);
  await generate("光从空气斜射向玻璃，入射角为 45°，画出反射与折射光路，标出法线。","p06");
  const sketch = await opticalImage();
  must(sketch.arrows === 3 && sketch.labels.includes("折射方向示意") && sketch.labels.includes("45°") &&
    !sketch.shaded && !/θ2=|n[12]=|1\.5/u.test(sketch.labels + sketch.alt),"定性光路不得编造折射角与折射率");
  await check("!byTestId('figure-param-n1') && !byTestId('figure-param-n2') && byTestId('figure-protection').textContent.includes('只示意折射方向')","定性光路提示");
  await capture("figure-preview-paper","qa-optical-sketch");
  artifacts.push(await page.screenshot("optical-sketch.png",'[data-testid="figure-preview-paper"]'));
  await put("figure-intent","玻璃折射率为 1.6");
  await generate("光从空气射入玻璃，入射角 45°，请精确绘制折射光路并标明折射角。","p06");
  await check("byTestId('figure-protection').textContent.includes('已按补充条件')","显示定量光路的参数来源");
  for (const step of ["预览","重绘"]) {
    if (step === "重绘") {
      await tap("figure-rerender");
      await check("!byTestId('figure-rerender').disabled && !byTestId('figure-adopt').disabled","定量光路重新绘制完毕");
    }
    const exact = await opticalImage();
    must(exact.arrows === 2 && /θ2=26(?:\.\d+)?°/u.test(exact.labels) &&
      !/折射方向示意|n[12]=|1\.6/u.test(exact.labels+exact.alt),step+"保留按折射定律算出的角度且隐藏题干外参数");
  }
  await put("figure-intent","");
  await generate("光从玻璃射向空气，入射角为 41.8°，求折射角。","p06");
  await check("byTestId('figure-incident-only') && !byTestId('figure-param-phenomenon') && byTestId('figure-param-incident-angle').validity.valid",
    "仅入射光线和有效的小数角度");
  const near = await opticalImage();
  await check("!byTestId('figure-param-n1') && !byTestId('figure-param-n2') && byTestId('figure-protection').textContent.includes('请在题干中补充折射率')",
    "不把绘图参考值当成题目的已知条件");
  must(!near.shaded && !/n[12]=|1\.5/u.test(near.labels) && near.arrows === 1 && near.labels.includes("41.8°") && near.labels.includes("玻璃") && near.labels.includes("空气") &&
    !/全反射|θ2=|θ1'|临界角/u.test(near.labels + near.alt),"接近临界角时只标入射条件");
  await capture("figure-preview-paper","qa-optical-angle");
  await put("figure-param-incident-angle","55");
  await check("byTestId('figure-mismatch')?.textContent.includes('入射角') && byTestId('figure-adopt').disabled",
    "角度变化时提示教师核对题干");
  must(await page.evaluate("return !byTestId('figure-rerender').disabled"),"只画入射图时跨过临界角仍可预览");
  await tap("figure-rerender");
  await check("byTestId('figure-keep-difference') && !byTestId('figure-rerender').disabled && byTestId('figure-adopt').disabled",
    "重绘后的错误角度不能直接采用");
  await capture("figure-mismatch","qa-optical-review");
  await tap("figure-keep-difference");
  await check("!byTestId('figure-adopt').disabled","教师可有意保留错例");
  await put("figure-param-incident-angle","41.8");
  await check("!byTestId('figure-mismatch') && byTestId('figure-adopt').disabled","恢复原角度也需要重新绘制");
  await tap("figure-rerender");
  await check("!byTestId('figure-adopt').disabled && !byTestId('figure-keep-difference')","恢复后可采用");
  await generate("光从玻璃射向空气，入射角为 60°，判断是否发生全反射。","p06");
  const total = await opticalImage();
  must(total.arrows === 1 && total.labels.includes("60°") && !/全反射|临界角|θ2=|θ1'/u.test(total.labels + total.alt),
    "全反射题保留入射角，隐藏结论");
  await generate("光从玻璃射向空气，入射角 30°，折射角 60°，求玻璃的折射率。","p06");
  await check("byTestId('figure-param-n1').validity.valid && byTestId('figure-param-n2').validity.valid",
    "折射率输入允许精确值");
  const index = await opticalImage();
  must(!index.shaded && index.arrows === 2 && index.labels.includes("θ2=60°") &&
    !/n[12]=|1\.5|1\.73/u.test(index.labels + index.alt),"求折射率时去掉数字和光密阴影");
  await capture("figure-preview-paper","qa-optical-index");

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
  return { localTrial:true, protectedVertex:true, splitAndRender:true, touchDrag:true, opticalProtection:true, reviewMismatch:true, strictFormats:true, opticalSketch:true };
}
