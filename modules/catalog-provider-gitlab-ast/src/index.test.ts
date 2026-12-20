import { analyzeGitLabRepository } from './analyzer';

describe('catalog-provider-gitlab-ast (SQL/Java/Spring/OpenAPI AST)', () => {
  it('extracts directional Kafka, Oracle/Postgres DB, Stored Proc, Feign, and real OpenAPI contracts', () => {
    const result = analyzeGitLabRepository(
      {
        projectId: 101,
        projectSlug: 'ocb/ocb-integration-middleware/composite-layer/fund-transfer',
        serviceName: 'fund-transfer',
        gitlabGroup: 'composite-layer',
        branch: 'uat',
        commitSha: 'a1b2c3d4',
        files: [
          {
            path: 'src/main/resources/application-uat.yml',
            content: `
spring:
  datasource:
    url: jdbc:oracle:thin:@//oracle-uat.ocb.internal:1521/ESBDB
    password: secret-should-be-ignored
kafka:
  topics:
    payment-resp: billing.provider.payment.resp
    debit-req: billing.ft.debit.req
external:
  esb:
    url: https://esb-gateway.uat.ocb.vn/soap
`,
          },
          {
            path: 'src/main/java/vn/com/ocb/ft/FundTransferService.java',
            content: `
package vn.com.ocb.ft;

// Commented out false positive should NOT be matched:
// kafkaTemplate.send("fake.comment.topic", payload);

@FeignClient(name = "t24-adapter")
public interface T24Client {}

@Entity
@Table(name = "EB_USERS", schema = "ESBDATA")
public class EbUserEntity {}

public class FundTransferService {
  @KafkaListener(topics = "\${kafka.topics.payment-resp}", groupId = "fund-transfer-cg")
  public void onPaymentResp(String msg) {
    kafkaTemplate.send("\${kafka.topics.debit-req}", msg);
  }

  @Query("SELECT u.id FROM ESBDATA.OCBV_ACCOUNT u WHERE u.status = :status")
  public void findAccount() {
    jdbcTemplate.update("UPDATE ESBDATA.BILL_DUP_CHECK_SELF_GENQR_TRANS SET status = 'DONE' WHERE id = :id");
    new SimpleJdbcCall(ds)
      .withSchemaName("ESBDATA")
      .withCatalogName("PKG_BILLING")
      .withProcedureName("SP_INSERT_DUP_CHECK");
  }
}
`,
          },
          {
            path: 'src/main/resources/mappers/TransferMapper.xml',
            content: `
<mapper namespace="TransferMapper">
  <select id="getPartner">
    SELECT * FROM OCBQR_PARTNER WHERE id = #{id}
  </select>
  <insert id="saveRequest">
    INSERT INTO OCBQR_REQUEST_TRANSACTION (id, amount) VALUES (#{id}, #{amount})
  </insert>
</mapper>
`,
          },
          {
            path: 'api/openapi.yaml',
            content: `
openapi: 3.0.3
info:
  title: Fund Transfer Composite API
  version: 1.2.0
paths:
  /v1/transfers:
    post:
      summary: Execute fund transfer
      responses:
        '200':
          description: OK
`,
          },
          {
            path: 'api/empty-stub-openapi.yaml',
            content: `
openapi: 3.0.3
info:
  title: Legacy Stub
  version: 0.0.1
paths: {}
`,
          },
        ],
      },
      '2026-12-20T04:00:00.000Z',
      new Set(['fund-transfer', 't24-adapter']),
    );

    // Commented topic must NOT be extracted (AST beats substring matching!)
    expect(
      result.edges.some(e => e.targetEntityRef.includes('fake.comment.topic')),
    ).toBe(false);

    // Real Kafka producesTo & consumesFrom via Spring placeholder resolution
    expect(result.edges).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          sourceEntityRef: 'component:default/fund-transfer',
          targetEntityRef: 'resource:default/kafka-billing.provider.payment.resp',
          relationType: 'consumesFrom',
        }),
        expect.objectContaining({
          sourceEntityRef: 'component:default/fund-transfer',
          targetEntityRef: 'resource:default/kafka-billing.ft.debit.req',
          relationType: 'producesTo',
        }),
        // DB read view & write table & stored procedure
        expect.objectContaining({
          targetEntityRef: 'resource:default/oracle-esbdata.ocbv_account',
          relationType: 'readsFrom',
        }),
        expect.objectContaining({
          targetEntityRef:
            'resource:default/oracle-esbdata.bill_dup_check_self_genqr_trans',
          relationType: 'writesTo',
        }),
        expect.objectContaining({
          targetEntityRef:
            'resource:default/oracle-esbdata.pkg_billing.sp_insert_dup_check',
          relationType: 'writesTo',
        }),
        // MyBatis XML read & write
        expect.objectContaining({
          targetEntityRef: 'resource:default/oracle-ocbqr_partner',
          relationType: 'readsFrom',
        }),
        expect.objectContaining({
          targetEntityRef: 'resource:default/oracle-ocbqr_request_transaction',
          relationType: 'writesTo',
        }),
        // Feign internal dependency & Spring external ESB
        expect.objectContaining({
          targetEntityRef: 'component:default/t24-adapter',
          relationType: 'dependsOn',
        }),
        expect.objectContaining({
          targetEntityRef: 'resource:default/ext-esb',
          relationType: 'callsExternal',
        }),
      ]),
    );

    // Only real OpenAPI contract emitted; empty stub paths:{} rejected!
    const apis = result.entities.filter(e => e.kind === 'API');
    expect(apis).toHaveLength(1);
    expect(apis[0].metadata.title).toBe('Fund Transfer Composite API');
  });
});
