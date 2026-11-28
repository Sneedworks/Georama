import { gradeRgba8 } from '../../src/core/color/grade.ts';
import { createGlContext } from '../../src/renderer/render/gl/context.ts';
import { renderGrade } from '../../src/renderer/render/grade/program.ts';
import { assertTrue, freshCanvas, type GpuCase } from './index.ts';
import {
  GRADE_IMAGE_HEIGHT,
  GRADE_IMAGE_WIDTH,
  GRADE_PARAM_SETS,
  makeGradeImage,
} from './grade-vectors.ts';

// Card 1.2. The GPU readback must equal gradeRgba8's bytes on every fixed set, with no tolerance.
export const gradeCases: readonly GpuCase[] = [
  {
    name: 'grade: GPU bytes equal gradeRgba8 on the fixed vectors',
    run: () => {
      const context = createGlContext(freshCanvas());
      try {
        const gl = context.gl;
        const precision = gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.HIGH_FLOAT);
        assertTrue(precision !== null && precision.precision > 0, 'highp float is unavailable in the fragment shader');

        const image = makeGradeImage();
        let mismatches = 0;
        let first = '';
        GRADE_PARAM_SETS.forEach((params, setIndex) => {
          const cpu = gradeRgba8(image, GRADE_IMAGE_WIDTH, GRADE_IMAGE_HEIGHT, params);
          const gpu = renderGrade(gl, image, GRADE_IMAGE_WIDTH, GRADE_IMAGE_HEIGHT, params);
          for (let i = 0; i < cpu.length; i++) {
            if (cpu[i] !== gpu[i]) {
              mismatches++;
              if (first === '') {
                const px = i >> 2;
                const x = px % GRADE_IMAGE_WIDTH;
                const y = Math.floor(px / GRADE_IMAGE_WIDTH);
                first = `set ${setIndex} pixel (${x},${y}) channel ${i & 3}: cpu ${cpu[i]}, gpu ${gpu[i]}`;
              }
            }
          }
        });
        assertTrue(mismatches === 0, `${mismatches} mismatched bytes; first: ${first}`);
        const bytes = GRADE_IMAGE_WIDTH * GRADE_IMAGE_HEIGHT * 4 * GRADE_PARAM_SETS.length;
        return { detail: `${GRADE_PARAM_SETS.length} sets, ${bytes} bytes compared, 0 mismatches` };
      } finally {
        context.dispose();
      }
    },
  },
];
