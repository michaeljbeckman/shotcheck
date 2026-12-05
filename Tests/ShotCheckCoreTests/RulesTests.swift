import XCTest
@testable import ShotCheckCore

final class RulesTests: XCTestCase {
    let checker = Checker()

    func rules(_ lines: String...) -> [String] { checker.check(lines.map { TextLine($0) }).map(\.rule) }
    func matches(_ lines: String...) -> [String] { checker.check(lines.map { TextLine($0) }).map(\.match) }

    // The screenshot that got Moonwalk 1.1 rejected on Dec 4, 2026, as text recognition read it.
    func testTheFrameAppleRejected() {
        let findings = checker.check([TextLine("$14.99 once."), TextLine("iPhone, iPad and Mac."), TextLine("Unlock for $14.99")])
        XCTAssertEqual(findings.map(\.rule), ["price"])
        XCTAssertEqual(findings.first?.severity, .error)
        XCTAssertEqual(findings.first?.guideline, "2.3.7")
    }

    func testPricesInManyForms() {
        for said in ["$14.99", "$ 2.99", "€9,99", "9,99 €", "£4.99", "¥1,200", "₹499", "USD 14.99", "14.99 USD",
                     "Only 3 dollars", "R$ 29,90", "$1,299.99", "CHF 12.00", "₩5,500"] {
            XCTAssertEqual(rules(said), ["price"], said)
        }
    }

    // Vision sometimes reads "$" as "S". An amount with cents and a billing word is still a price.
    func testPriceWithoutTheSign() {
        XCTAssertEqual(rules("S14.99 once"), ["price"])
        XCTAssertEqual(rules("4.99/month"), ["price"])
        XCTAssertEqual(rules("2.99 per month"), ["price"])
        XCTAssertEqual(rules("29.99 a year"), ["price"])
    }

    // A price split over two lines by the recognizer.
    func testPriceAcrossLines() {
        XCTAssertEqual(rules("Pay 14.99", "once"), ["price"])
    }

    func testOrdinaryNumbersAreNotPrices() {
        for said in ["Version 2.3", "4.8 stars", "Step 1.5", "100% on device", "iOS 18.2", "12:30 PM", "3 of 4",
                     "Save 2 hours a week", "5,000 guides made", "macOS 15"] {
            XCTAssertEqual(rules(said), [], said)
        }
    }

    func testFree() {
        XCTAssertEqual(rules("Free to start"), ["free"])
        XCTAssertEqual(rules("Try it free"), ["free"])
        XCTAssertEqual(rules("FREE"), ["free"])
        XCTAssertEqual(rules("Kostenlos testen"), ["free"])
        XCTAssertEqual(rules("無料で始める"), ["free"])
        XCTAssertEqual(checker.check([TextLine("Free")]).first?.severity, .warning)
    }

    func testFreeThatIsNotAPrice() {
        for said in ["Hands-free", "Ad-free reading", "Distraction-free writing", "Free up space", "Freeform notes",
                     "Freedom to roam", "Free of ads", "Stress free mornings", "Feel free to ask", "Freehand drawing"] {
            XCTAssertEqual(rules(said), [], said)
        }
    }

    func testDiscounts() {
        XCTAssertEqual(rules("50% off this week"), ["discount"])
        XCTAssertEqual(rules("Limited time"), ["discount"])
        XCTAssertEqual(rules("Now on sale"), ["discount"])
        XCTAssertEqual(rules("Sale"), [])   // a word in a shop app's UI, not a claim
    }

    func testOtherPlatforms() {
        XCTAssertEqual(rules("Also on Android"), ["other-platforms"])
        XCTAssertEqual(rules("Get it on Google Play"), ["other-platforms"])
        XCTAssertEqual(rules("Play Store"), ["other-platforms"])
        XCTAssertEqual(rules("Open the window"), [])
        XCTAssertEqual(rules("Windows and doors"), [])
    }

    func testPlaceholders() {
        XCTAssertEqual(rules("Lorem ipsum dolor sit amet"), ["placeholder"])
        XCTAssertEqual(rules("TODO: real copy"), ["placeholder"])
        XCTAssertEqual(rules("[Insert headline]"), ["placeholder"])
        XCTAssertEqual(rules("Today"), [])
    }

    func testBeta() {
        XCTAssertEqual(rules("Beta"), ["beta"])
        XCTAssertEqual(rules("Demo version"), ["beta"])
        XCTAssertEqual(rules("Alphabet"), [])
        XCTAssertEqual(rules("Betamax"), [])
    }

    // Moonwalk 1.1's replacement frames: nothing to flag.
    func testCleanFrames() {
        XCTAssertEqual(rules("Walk through anything.", "Press Record.", "Say \"circle this\".",
                             "Screenshot now, say it later.", "You talk. It writes.", "No account. On your device."), [])
    }

    func testDisableAndAllow() {
        XCTAssertEqual(Checker(disabled: ["free"]).check([TextLine("Free")]).count, 0)
        XCTAssertEqual(Checker(allowed: ["Free"]).check([TextLine("Free Fire")]).count, 0)
        XCTAssertEqual(Checker(allowed: ["Free"]).check([TextLine("$1.99")]).map(\.rule), ["price"])
    }

    func testOneFindingPerMatch() {
        XCTAssertEqual(matches("$14.99 once", "$14.99 once"), ["$14.99"])
    }
}
