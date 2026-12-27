import { z } from 'zod';
import { artifactCatalog } from './artifactCatalog';

/**
 * 컴포넌트 계약 — 카탈로그(zod 스키마)에서 파생한 기계 판독용 설명.
 *
 * 에이전트가 스킬 문서의 복사본 대신 `artifact-build contract`로 현재
 * 설치된 버전의 계약을 직접 읽게 하기 위한 것이다. 카탈로그가 단일
 * 출처이므로 계약이 문서와 어긋날 수 없다(드리프트 구조적 차단).
 * props는 JSON Schema로 내보낸다. superRefine 같은 커스텀 검증
 * (예: Decision의 chosen 최대 1개, DataTable 행 길이)은 JSON Schema에
 * 표현되지 않으므로 빌드 검증이 최종 판정이다.
 */

export type ComponentContract = {
  name: string;
  description: string;
  slots: string[];
  props: Record<string, unknown>;
};

export function componentContracts(): ComponentContract[] {
  const components = artifactCatalog.data.components as Record<
    string,
    { description?: string; props: z.ZodType; slots?: readonly string[] }
  >;
  return artifactCatalog.componentNames.map((name) => {
    const comp = components[name];
    const props = z.toJSONSchema(comp.props) as Record<string, unknown>;
    delete props.$schema;
    return {
      name,
      description: comp.description ?? '',
      slots: comp.slots ? [...comp.slots] : [],
      props,
    };
  });
}
