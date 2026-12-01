# 五阶魔方（5×5×5）离线求解器

本项目为纯原创、零依赖的浏览器原生五阶魔方（5×5×5）交互与求解应用。

## 离线运行方式

无需构建工具、后端服务或任何外部 CDN 资源。直接用现代浏览器（Chrome / Firefox / Safari / Edge）打开 `candidate/hydrogen/index.html`（`file://` 协议即可）即可运行。

## 文件结构

- `index.html`：页面结构与 UI 控件（`cube-view`、`cube-scramble`、`cube-import-input`、`cube-import`、`cube-solve`、`cube-reset`、`cube-error`）。
- `styles.css`：深色主题响应式布局样式。
- `cube-model.js`：基于 3D 坐标 `(x, y, z) ∈ {-2..2}³` 与外法向量的五阶魔方模型、150 字符 `URFDLB` 编解码、全量记号解析器（支持 `R`/`Rw`/`3Rw`~`5Rw`/`2R`~`4R`/`2-3Rw` 及 `'`/`2` 后缀）以及局面合法性校验器。
- `cube-solver.js`：原创五阶归约法求解器。
- `cube-renderer.js`：原生 HTML5 Canvas 2D 立体投影与逐层旋转动画渲染器，支持鼠标/触摸自由拖动观察视角。
- `app.js`：状态管理、异步求解与逐帧旋转提交、取消逻辑及 `window.benchCube.getState()` 接口。

## 算法说明

1. **局面合法性校验与整块朝向对齐（Stage 0）**：
   - 检查长度 150、字符集 `URFDLB` 及各颜色精确 25 枚。
   - 检查 6 枚固定中心块是否构成合法的 24 种三维手性朝向之一，并通过 `5Xw` 整块转动序列将其对齐至标准 `URFDLB` 朝向（该对齐转动也会实际播放并记录在 `moveLog` 中）。
   - 校验角块置换与扭转和（`mod 3 ≡ 0`）、中棱块置换与翻转和（`mod 2 ≡ 0`）、角块与中棱块奇偶性一致、24 枚翼棱块手性双射，以及十字中心块（+-center）与斜角中心块（X-center）各色 4 枚。
2. **中心块归位（Stage 1）**：
   - 按 `U → D → F → R → B` 顺序，利用预生成的 8 步纯 3-轮换交换子（X-center 与 +-center 各自独立）逐块还原所有 48 枚活动中心块，不破坏已还原面与棱角。
3. **棱块配对（Stage 2）**：
   - 以 `FR` 为工作槽位，利用纯翼棱 3-轮换交换子 `[slice, R U R' U']` 与 `[slice, R U R' F R' F' R]` 逐步配对全部 12 组翼棱与中棱。
   - 当仅剩最后 1 条棱存在单棱翼棱奇偶（OLL Parity）时，在 `UF` 位执行五阶单棱翻转公式还原。
4. **三阶降阶求解（Stage 3）**：
   - 中心与棱块全部归并后，仅使用外层转动 `U/R/F/D/L/B` 按层先法（`D` 面十字 BFS → `D` 层角块 → 中层棱块 → 两步 OLL → 两步 PLL）完成最终复原。
