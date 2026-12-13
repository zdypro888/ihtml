package attachment

import (
	"archive/zip"
	"bytes"
	"io"
	"strings"
	"testing"

	"github.com/zdypro888/ihtml"
)

const (
	wordMIME  = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
	slideMIME = "application/vnd.openxmlformats-officedocument.presentationml.presentation"
	sheetMIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
)

type xmlPart struct{ name, body string }

func officeFixture(t *testing.T, mime string, files ...xmlPart) (string, error) {
	t.Helper()
	var body bytes.Buffer
	z := zip.NewWriter(&body)
	for _, file := range files {
		w, err := z.Create(file.name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err = io.WriteString(w, file.body); err != nil {
			t.Fatal(err)
		}
	}
	if err := z.Close(); err != nil {
		t.Fatal(err)
	}
	list, err := Prepare([]ihtml.ChatAttachment{{Name: "report", MIME: mime, Data: body.Bytes()}}, false)
	if err != nil {
		return "", err
	}
	if len(list) != 1 || list[0].MIME != "text/plain" {
		t.Fatal("bad Office conversion")
	}
	return string(list[0].Data), nil
}

func TestWordRunsPreserveUserText(t *testing.T) {
	got, err := officeFixture(t, wordMIME, xmlPart{"word/document.xml", `<w:document>
<w:p><w:pPr><w:tabs><w:tab w:pos="840"/></w:tabs></w:pPr>
<w:r><w:t>报</w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>告</w:t><w:tab/><w:t>记录</w:t><w:br/><w:t>换行</w:t></w:r></w:p>
<w:p><w:r><w:t xml:space="preserve"> 下一段</w:t></w:r></w:p></w:document>`})
	if err != nil || got != "报告\t记录\n换行\n 下一段" {
		t.Fatalf("text=%q err=%v", got, err)
	}
}

func TestOfficeUsesDisplayOrderAndOnlyLocalReferencedContent(t *testing.T) {
	a := xmlPart{"ppt/slides/slide2.xml", "<a:p><a:t>第</a:t><a:t>二页</a:t></a:p>"}
	b := xmlPart{"ppt/slides/slide10.xml", "<a:p><a:t>第一页</a:t></a:p>"}
	got, err := officeFixture(t, slideMIME, b, a,
		xmlPart{"ppt/slides/slide11.xml", "<t>removed</t>"},
		xmlPart{"ppt/slides/slide12.xml", "<t>external</t>"},
		xmlPart{"ppt/presentation.xml", `<p:sldIdLst xmlns:r="urn:rels"><p:sldId id="222" r:id="b"/><p:sldId id="111" r:id="a"/><p:sldId id="333" r:id="c"/></p:sldIdLst>`},
		xmlPart{"ppt/_rels/presentation.xml.rels", `<Relationships><Relationship Id="a" Target="/ppt/slides/slide2.xml"/><Relationship Id="b" Target="slides/slide10.xml"/><Relationship Id="c" Target="slides/slide12.xml" TargetMode="External"/></Relationships>`})
	if err != nil || got != "第一页\n第二页" {
		t.Fatalf("slides=%q err=%v", got, err)
	}
	got, err = officeFixture(t, slideMIME, b, a, xmlPart{"ppt/slides/slideNotes.xml", "<t>ignored</t>"})
	if err != nil || got != "第二页\n第一页" {
		t.Fatalf("fallback order=%q err=%v", got, err)
	}
	got, err = officeFixture(t, sheetMIME,
		xmlPart{"xl/worksheets/sheet1.xml", `<row><c r="B2" t="s"><v>1</v></c></row>`},
		xmlPart{"xl/worksheets/sheet2.xml", `<row><c r="D5"><v>49</v></c></row>`},
		xmlPart{"xl/worksheets/sheet3.xml", `<row/>`},
		xmlPart{"xl/sharedStrings.xml", `<sst><si><t>unused</t></si><si><r><t>金</t></r><r><t>额</t></r></si></sst>`},
		xmlPart{"xl/workbook.xml", `<sheets xmlns:r="urn:rels"><sheet name="一" r:id="b"/><sheet name="二" r:id="a"/><sheet name="空表" r:id="c"/></sheets>`},
		xmlPart{"xl/_rels/workbook.xml.rels", `<Relationships><Relationship Id="a" Target="worksheets/sheet1.xml"/><Relationship Id="b" Target="/xl/worksheets/sheet2.xml"/><Relationship Id="c" Target="worksheets/sheet3.xml"/></Relationships>`})
	if err != nil || got != "一\nD5: 49\n二\nB2: 金额" {
		t.Fatalf("sheets=%q err=%v", got, err)
	}
}

func TestOfficeTextBoundsAndInvalidParts(t *testing.T) {
	const word = "word/document.xml"
	const sheet = "xl/worksheets/sheet1.xml"
	if got, err := officeFixture(t, wordMIME, xmlPart{word, "<p><t>" + strings.Repeat("A", inputAttachmentText) + "</t></p>"}); err != nil || len(got) != inputAttachmentText {
		t.Fatal("did not accept exact text budget", err)
	}
	for _, tc := range []struct {
		mime  string
		parts []xmlPart
	}{
		{wordMIME, []xmlPart{{word, "<t>" + strings.Repeat("A", inputAttachmentText+1) + "</t>"}}},
		{wordMIME, []xmlPart{{word, "<p>" + strings.Repeat(" ", inputAttachmentBytes) + "<t>large</t></p>"}}},
		{wordMIME, []xmlPart{{word, "<t>one</t>"}, {word, "<t>two</t>"}}},
		{sheetMIME, []xmlPart{{sheet, `<sheetData><c r="B4"/></sheetData>`}}},
		{sheetMIME, []xmlPart{{sheet, `<sheetData><c r="Z9" t="s"><v>9</v></c></sheetData>`}}},
		{sheetMIME, []xmlPart{{sheet, `<sheetData><c r="A1" t="s"><v>0</v></c></sheetData>`}, {"xl/sharedStrings.xml", "<sst><si><t>name</t></si></sst><"}}},
		{slideMIME, []xmlPart{{"ppt/slides/slide_archive.xml", "<t>hidden</t>"}}},
	} {
		if _, err := officeFixture(t, tc.mime, tc.parts...); err == nil {
			t.Errorf("accepted malformed or empty %s", tc.parts[0].name)
		}
	}
}
